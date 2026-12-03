'use strict';

// S2-11 渲染层结构守卫：app.js 只做事件绑定与启动编排，业务按职责拆到同目录 classic script。
// 这些脚本共享全局作用域，加载顺序即依赖顺序，因此顺序与“声明不重复”是必须长期守住的约束。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');
const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
const businessFiles = order.filter(name => !['web-bridge.js', 'desktop-api.js', 'run-state.js'].includes(name));
const source = name => fs.readFileSync(path.join(RENDERER, name), 'utf8');

test('渲染脚本加载顺序：边界/状态模型在前，app.js 组合与启动在最后', () => {
  assert.deepEqual(order.slice(0, 3), ['web-bridge.js', 'desktop-api.js', 'run-state.js']);
  assert.equal(order[order.length - 1], 'app.js');
  assert.ok(order.indexOf('state.js') < order.indexOf('dom.js'), '状态声明必须先于 DOM 工具');
  for (const name of ['workbench.js', 'login-view.js', 'config-store.js', 'clients.js', 'datacenters.js', 'accounts.js', 'login-run.js', 'diagnostics.js', 'navigation.js']) {
    assert.ok(order.includes(name), `index.html 必须加载 ${name}`);
    assert.ok(order.indexOf(name) < order.indexOf('app.js'), `${name} 必须先于 app.js 加载`);
  }
  for (const name of order) assert.ok(fs.existsSync(path.join(RENDERER, name)), `${name} 必须存在`);
});

test('拆分后的每个脚本都能独立通过语法解析', () => {
  for (const name of order) assert.doesNotThrow(() => new vm.Script(source(name), { filename: name }), name);
});

test('全局函数声明不重复（共享作用域下重复声明会静默覆盖）', () => {
  const seen = new Map();
  for (const name of businessFiles) {
    for (const [, fn] of source(name).matchAll(/^(?:async )?function ([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
      assert.equal(seen.has(fn), false, `${fn} 在 ${seen.get(fn)} 与 ${name} 重复声明`);
      seen.set(fn, name);
    }
  }
  assert.ok(seen.size > 40, '拆分后应保留全部业务函数');
});

test('app.js 不再承载业务函数，仅保留事件绑定与 boot', () => {
  const app = source('app.js');
  assert.deepEqual([...app.matchAll(/^(?:async )?function ([A-Za-z_$][A-Za-z0-9_$]*)/gm)].map(match => match[1]), ['boot']);
  assert.ok(app.split('\n').length < 100, 'app.js 应保持精简组合层');
  assert.ok(app.includes('boot();'), 'app.js 必须触发启动');
});

test('状态声明集中在 state.js，且每个状态变量只声明一次', () => {
  const declared = new Map();
  for (const name of businessFiles) {
    for (const [, variable] of source(name).matchAll(/^(?:let|const|var) ([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
      assert.equal(declared.has(variable), false, `${variable} 在 ${declared.get(variable)} 与 ${name} 重复声明`);
      declared.set(variable, name);
    }
  }
  for (const variable of ['appConfig', 'clients', 'selectedClientId', 'accounts', 'dataCenters', 'selectedDataCenter', 'running', 'activeAccountId', 'workspacePage', 'logs']) {
    assert.equal(declared.get(variable), 'state.js', `${variable} 应在 state.js 声明`);
  }
  for (const helper of ['$', '$$', 'escapeHtml', 'now', 'uniqueStrings']) assert.equal(declared.get(helper), 'dom.js', `${helper} 应在 dom.js 声明`);
});

test('业务脚本不绕过 desktop-api 直接访问 preload bridge', () => {
  for (const name of businessFiles) assert.equal(source(name).includes('window.easDesktop'), false, name);
});
