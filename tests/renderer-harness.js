// 渲染层测试 harness：用最小假 DOM + vm 上下文加载 index.html 声明的全部渲染脚本。
// 目的：在不引入 jsdom 等新依赖的前提下，对渲染层做"先测后拆"的行为固化测试（路线图 S2-11）。
// 只实现 app 系列脚本实际用到的 DOM 子集；选择器列表（$$）由测试按需注册静态元素。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');

const BRIDGE_METHODS = [
  'getEnvironment', 'probeEnvironment', 'getConfig', 'saveConfig', 'checkCredential', 'storeCredential', 'deleteCredential',
  'getPaths', 'getLaunchMode', 'hideWindow', 'startFoundationRun', 'startAccountRun', 'stopRun', 'discoverDataCenters',
  'inspectClient', 'getEasSettings', 'saveEasSettings', 'openClientSettings', 'pickLauncher', 'pickClientDirectory',
  'getDiagnosticPreview', 'exportDiagnosticBundle'
];

function defaultConfig() {
  return {
    global: { startup_timeout_seconds: 120, login_timeout_seconds: 60, poll_interval_seconds: 0.5, retry_count: 1, continue_on_error: true },
    clients: [],
    active_client_id: null,
    ui: { login_window_title: '金蝶EAS Cloud系统登录' },
    accounts: []
  };
}

class FakeElement {
  constructor(document, selector, tag = 'div') {
    this.ownerDocument = document;
    this.tagName = tag.toUpperCase();
    this.__selector = selector;
    this.__innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.dataset = {};
    this.__classes = new Set();
    this.__attrs = {};
    this.__listeners = {};
    this.__children = new Map();
    this.__fields = null;
    this.classList = {
      add: (...names) => names.forEach(name => this.__classes.add(name)),
      remove: (...names) => names.forEach(name => this.__classes.delete(name)),
      contains: name => this.__classes.has(name),
      toggle: (name, force) => {
        const next = force === undefined ? !this.__classes.has(name) : Boolean(force);
        if (next) this.__classes.add(name); else this.__classes.delete(name);
        return next;
      }
    };
  }

  get id() { return this.__attrs.id || ''; }
  set id(value) { this.__attrs.id = String(value); }
  get className() { return [...this.__classes].join(' '); }

  // 替换 <option> 列表后，真实 <select>.value 会落到第一个选项；按同样规则模拟，避免测试读到过期值。
  get innerHTML() { return this.__innerHTML; }
  set innerHTML(html) {
    this.__innerHTML = html;
    const option = /<option value="([^"]*)"/.exec(html);
    if (option) this.value = option[1];
  }

  get elements() {
    if (!this.__fields) {
      this.__fields = {};
      this.__fieldsProxy = new Proxy(this.__fields, {
        get: (target, key) => {
          if (typeof key !== 'string') return undefined;
          if (!(key in target)) target[key] = new FakeElement(this.ownerDocument, `${this.__selector} [name=${key}]`, 'input');
          return target[key];
        }
      });
    }
    return this.__fieldsProxy;
  }

  reset() {
    for (const field of Object.values(this.__fields || {})) { field.value = ''; field.checked = false; }
  }

  focus() { this.ownerDocument.__activeElement = this; }

  setAttribute(name, value) { this.__attrs[name] = String(value); }
  getAttribute(name) { return name in this.__attrs ? this.__attrs[name] : null; }
  removeAttribute(name) { delete this.__attrs[name]; }

  addEventListener(type, listener) { (this.__listeners[type] ||= []).push(listener); }
  removeEventListener(type, listener) { this.__listeners[type] = (this.__listeners[type] || []).filter(item => item !== listener); }

  async dispatch(type, event = {}) {
    const base = { type, currentTarget: this, target: this, preventDefault() {}, stopPropagation() {} };
    for (const listener of this.__listeners[type] || []) await listener({ ...base, ...event });
    const inline = this[`on${type}`];
    if (typeof inline === 'function') await inline({ ...base, ...event });
  }

  querySelector(selector) {
    if (!this.__children.has(selector)) this.__children.set(selector, new FakeElement(this.ownerDocument, `${this.__selector} ${selector}`));
    return this.__children.get(selector);
  }

  querySelectorAll() { return []; }
}

class FakeFormData {
  constructor(form) { this.form = form; }
  get(name) { const field = this.form?.elements?.[name]; return field ? field.value : null; }
}

// 从 index.html 取两类静态信息：带 hidden 属性的元素（初始必须隐藏，例如 #workbench-view），
// 以及 class → 带 id 的元素列表（让 $$('.side-drawer') 与 querySelector('#id') 返回同一批元素）。
const indexHtml = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
const hiddenIds = new Set();
const classIds = new Map();
for (const [tag] of indexHtml.matchAll(/<[a-z]+[^>]*>/g)) {
  const id = /\sid="([^"]+)"/.exec(tag)?.[1];
  if (!id) continue;
  if (/\shidden(?:\s|>)/.test(tag)) hiddenIds.add(id);
  for (const [, names] of tag.matchAll(/\sclass="([^"]+)"/g)) {
    for (const name of names.split(/\s+/)) {
      if (!classIds.has(name)) classIds.set(name, []);
      classIds.get(name).push(id);
    }
  }
}

function createDocument() {
  const document = {
    body: null,
    __elements: new Map(),
    __lists: {},
    __activeElement: null,
    querySelector(selector) {
      if (!this.__elements.has(selector)) {
        const element = new FakeElement(this, selector);
        if (selector.startsWith('#')) element.id = selector.slice(1);
        if (hiddenIds.has(selector.slice(1))) element.hidden = true;
        this.__elements.set(selector, element);
      }
      return this.__elements.get(selector);
    },
    querySelectorAll(selector) {
      const fromHtml = selector.startsWith('.') ? (classIds.get(selector.slice(1)) || []).map(id => this.querySelector(`#${id}`)) : [];
      return [...fromHtml, ...(this.__lists[selector] || [])];
    },
    addEventListener() {},
    createElement: tag => new FakeElement(document, `<${tag}>`, tag)
  };
  document.body = new FakeElement(document, 'body', 'body');
  return document;
}

function createLocalStorage() {
  const data = new Map();
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: key => { data.delete(key); },
    __data: data
  };
}

function createBridge() {
  const calls = [];
  const bridge = {
    __calls: calls,
    __results: {},
    __listener: null,
    onTaskEvent(listener) { bridge.__listener = listener; return () => {}; }
  };
  for (const method of BRIDGE_METHODS) {
    if (method === 'onTaskEvent') continue;
    bridge[method] = (...args) => {
      calls.push({ method, args });
      const configured = bridge.__results[method];
      const result = typeof configured === 'function' ? configured(...args) : configured;
      return Promise.resolve(result === undefined ? {} : result);
    };
  }
  bridge.__callsOf = method => calls.filter(call => call.method === method);
  bridge.__lastCall = method => { const list = bridge.__callsOf(method); return list.length ? list[list.length - 1] : null; };
  return bridge;
}

function scriptOrder() {
  const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
  return [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]).filter(name => name !== 'web-bridge.js');
}

// 返回：{ context, document, bridge, config, call(name), ready(), load() }
// setup(document, bridge) 在加载脚本之前执行，用于预注册 $$ 列表里的静态元素（返回值挂到 registered）。
async function loadRenderer({ config, files, setup } = {}) {
  const document = createDocument();
  const bridge = createBridge();
  const localStorage = createLocalStorage();
  const context = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    structuredClone: value => JSON.parse(JSON.stringify(value)),
    FormData: FakeFormData,
    localStorage,
    document,
    Date
  };
  context.window = context;
  context.window.easDesktop = bridge;
  // 主进程真实返回形状的默认值；测试按需覆盖单个方法。
  Object.assign(bridge.__results, {
    getConfig: { config: config || defaultConfig() },
    saveConfig: { valid: true },
    checkCredential: { available: false },
    storeCredential: { stored: true },
    deleteCredential: { deleted: true },
    inspectClient: { valid: true },
    probeEnvironment: { launcher: { parsed: false, error: '未找到启动器' }, session: { type: 'console' }, capabilities: [] },
    getLaunchMode: 'login',
    discoverDataCenters: { ok: true, dataCenters: [] },
    startAccountRun: { status: 'FAILED', message: '登录失败' },
    startFoundationRun: { status: 'SUCCESS', succeeded: 0, total: 0 },
    stopRun: { stopped: false },
    getEasSettings: { ok: false },
    saveEasSettings: { ok: true, changed: true },
    exportDiagnosticBundle: { exported: true, bytes: 0 }
  });
  vm.createContext(context);
  const registered = setup ? setup(document, bridge) : undefined;
  const scriptFiles = files || scriptOrder();
  for (const name of scriptFiles) {
    const source = fs.readFileSync(path.join(RENDERER, name), 'utf8');
    vm.runInContext(source, context, { filename: name });
  }
  const api = {
    context,
    document,
    bridge,
    localStorage,
    files: scriptFiles,
    registered,
    // 公共动作入口：拆分前是全局函数，拆分后挂在 window.easApp.app；两种形态都能取到。
    call(name, ...args) {
      const fn = context.easApp?.app?.[name] ?? context[name];
      if (typeof fn !== 'function') throw new Error(`渲染层动作不可用：${name}`);
      return fn(...args);
    },
    async ready() {
      for (let i = 0; i < 500 && !context.__easRpaReady; i += 1) await new Promise(resolve => setImmediate(resolve));
      if (!context.__easRpaReady) throw new Error('渲染层 boot 未完成');
    },
    toast: () => document.querySelector('#toast').textContent
  };
  await api.ready();
  return api;
}

module.exports = { loadRenderer, scriptOrder, defaultConfig, RENDERER };
