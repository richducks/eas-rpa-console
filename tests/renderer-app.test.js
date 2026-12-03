const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadRenderer, scriptOrder, RENDERER } = require('./renderer-harness');

// 前端已恢复为“EAS 自动登录中心”（0.28 台账双栏）布局：
// 顶部页签导航（登录/诊断/日志/设置）+ 数据中心/账号双栏 + 客户端/账号/数据中心弹窗。
// 行为固化只断言可观察行为（bridge 调用、DOM 输出、toast），不断言内部实现。

function fixtureConfig() {
  return {
    global: { startup_timeout_seconds: 120, login_timeout_seconds: 60, poll_interval_seconds: 0.5, retry_count: 1, continue_on_error: true },
    clients: [
      { id: 'c1', remark: '本机', client_directory: '/opt/eas', desktop_file: null, command: null, working_directory: null, detected_version: '8.5', data_centers: [] },
      { id: 'c2', remark: '备用', client_directory: '/opt/eas2', desktop_file: null, command: null, working_directory: null, detected_version: null, data_centers: ['D1'] },
      { id: 'c3', remark: '孤岛', client_directory: '/opt/eas3', desktop_file: null, command: null, working_directory: null, detected_version: null, data_centers: [] }
    ],
    active_client_id: 'c2',
    ui: {},
    accounts: [{ id: 'a1', client_id: 'c2', name: 'alice', data_center: 'D1', username: 'alice', password_keyring_service: 'eascloud-rpa', password_keyring_key: 'a1', enabled: true }]
  };
}

function emptyConfig() {
  return { global: { startup_timeout_seconds: 120, login_timeout_seconds: 60, poll_interval_seconds: 0.5, retry_count: 1, continue_on_error: true }, clients: [], active_client_id: null, ui: {}, accounts: [] };
}

const readyEnvironment = { launcher: { parsed: true }, session: { type: 'x' }, capabilities: [{ id: 'display', name: '显示', detail: 'ok', available: true, status: '可用' }] };
const ready = bridge => { bridge.__results.probeEnvironment = readyEnvironment; bridge.__results.checkCredential = { available: true }; };
// vm 上下文里的数组/对象原型不同，比较前先转成主上下文的普通结构。
const plain = value => JSON.parse(JSON.stringify(value));
const isOpen = (harness, selector) => harness.document.querySelector(selector).__classes.has('open');
const lastConfig = harness => harness.bridge.__lastCall('saveConfig').args[0];

test('启动：读取配置后选中 active_client_id，数据中心/账号列表与就绪状态同步渲染', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  assert.equal(d.querySelector('#client-select').innerHTML, '<option value="c1" >本机</option><option value="c2" selected>备用</option><option value="c3" >孤岛</option>');
  assert.match(d.querySelector('#datacenter-list').innerHTML, /class="center-item active" data-center="D1"/);
  assert.match(d.querySelector('#datacenter-list').innerHTML, /1 个账号/);
  assert.match(d.querySelector('#account-list').innerHTML, /alice/);
  assert.match(d.querySelector('#account-list').innerHTML, /需要密码/);
  assert.equal(d.querySelector('#account-title').textContent, 'D1');
  assert.equal(d.querySelector('#datacenter-source').textContent, '1 个可用');
  assert.equal(d.querySelector('#account-subtitle').textContent, '1 个账号 · 1 个参与登录');
  assert.equal(d.querySelector('#app-status').querySelector('span').textContent, '需要设置');
  assert.equal(d.querySelector('#run-button').disabled, true);
  assert.equal(d.querySelector('#active-client-label').textContent, '备用');
  assert.equal(d.querySelector('#active-client-meta').textContent, 'EAS 兼容模式 · 1 个数据中心');
  assert.equal(d.querySelector('#settings-client-count').textContent, '3 个客户端');
  assert.deepEqual(plain(h.bridge.__calls.map(call => call.method)), ['getConfig', 'checkCredential', 'probeEnvironment']);
  assert.equal(d.querySelector('#startup-timeout').value, 120);
  assert.match(d.querySelector('#diagnostic-summary').innerHTML, /当前客户端需要检查/);
});

test('启动：没有客户端时各区域给出引导文案，登录与批量登录均禁用', async () => {
  const h = await loadRenderer({ config: emptyConfig() });
  const d = h.document;
  assert.equal(d.querySelector('#client-select').innerHTML, '<option value="">尚未添加客户端</option>');
  assert.equal(d.querySelector('#client-select').disabled, true);
  assert.match(d.querySelector('#datacenter-list').innerHTML, /先添加 EAS 客户端/);
  assert.match(d.querySelector('#account-list').innerHTML, /先选择客户端/);
  assert.equal(d.querySelector('#datacenter-source').textContent, '等待客户端');
  assert.equal(d.querySelector('#setup-client em').textContent, '添加');
  assert.equal(d.querySelector('#setup-summary').textContent, '先添加这台电脑上的 EAS 客户端。');
  assert.match(d.querySelector('#diagnostic-summary').innerHTML, /需要先添加客户端/);
  assert.equal(d.querySelector('#run-button').disabled, true);
  assert.equal(h.bridge.__callsOf('probeEnvironment').length, 0);
});

test('启动：配置损坏自动恢复时提示；迁移失败写入告警日志', async () => {
  const first = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.getConfig = { config: fixtureConfig(), recovery: { recovered: true } }; } });
  assert.equal(first.toast(), '检测到配置损坏，已自动恢复最近一次有效设置');
  assert.doesNotMatch(first.document.querySelector('#terminal').innerHTML, /\[WARN\]/);
  const second = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.getConfig = { config: fixtureConfig(), recovery: { migrationError: 'disk' } }; } });
  assert.match(second.document.querySelector('#terminal').innerHTML, /\[WARN\]/);
  assert.match(second.document.querySelector('#terminal').innerHTML, /disk/);
});

test('goTo：页签切换、持久化与未知页回退', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  await h.call('goTo', 'environment');
  assert.ok(d.querySelector('#environment-page').__classes.has('active'));
  assert.ok(!d.querySelector('#dashboard-page').__classes.has('active'));
  assert.equal(h.localStorage.getItem('eas-active-page'), 'environment');
  // 每次进入诊断页都会重新探测环境。
  const probes = h.bridge.__callsOf('probeEnvironment').length;
  await h.call('goTo', 'environment');
  assert.equal(h.bridge.__callsOf('probeEnvironment').length, probes + 1);
  await h.call('goTo', 'dashboard');
  assert.ok(d.querySelector('#dashboard-page').__classes.has('active'));
  assert.ok(!d.querySelector('#environment-page').__classes.has('active'));
  await h.call('goTo', 'settings');
  assert.ok(d.querySelector('#settings-page').__classes.has('active'));
  assert.equal(h.localStorage.getItem('eas-active-page'), 'settings');
  await h.call('goTo', 'unknown');
  assert.ok(!d.querySelector('#settings-page').__classes.has('active'));
  assert.ok(!d.querySelector('#dashboard-page').__classes.has('active'));
  assert.equal(h.localStorage.getItem('eas-active-page'), 'unknown');
});

test('goTo：导航按钮按 data-page 切换页签', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: document => {
    const buttons = ['dashboard', 'environment', 'logs'].map(page => {
      const button = document.createElement('button');
      button.dataset.page = page;
      return button;
    });
    document.__lists['.nav-item'] = buttons;
    return { buttons };
  } });
  await h.registered.buttons[1].dispatch('click');
  assert.ok(h.document.querySelector('#environment-page').__classes.has('active'));
  assert.equal(h.localStorage.getItem('eas-active-page'), 'environment');
  await h.registered.buttons[0].dispatch('click');
  assert.ok(h.document.querySelector('#dashboard-page').__classes.has('active'));
});

test('单账号登录：缺密码先引导设置，有密码直接启动任务', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  await h.call('runSingle', 'a1');
  assert.equal(h.toast(), '先为此账号设置密码');
  assert.ok(isOpen(h, '#account-modal'));
  assert.equal(h.bridge.__callsOf('startAccountRun').length, 0);
  h.bridge.__results.checkCredential = { available: true };
  h.bridge.__results.startAccountRun = { status: 'SUCCESS' };
  await h.call('runSingle', 'a1');
  assert.equal(h.toast(), '登录成功');
  assert.deepEqual(plain(h.bridge.__lastCall('startAccountRun').args), ['a1']);
  assert.match(h.document.querySelector('#terminal').innerHTML, /开始登录 备用 \/ D1 \/ alice/);
});

test('单账号登录：进行中再次点击转为停止，结束后状态恢复', async () => {
  let release;
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => {
    bridge.__results.checkCredential = { available: true };
    bridge.__results.startAccountRun = () => new Promise(resolve => { release = resolve; });
  } });
  const first = h.call('runSingle', 'a1');
  for (let i = 0; i < 50 && !release; i += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.document.querySelector('#client-select').disabled, true);
  await h.call('runSingle', 'a1');
  assert.equal(h.bridge.__callsOf('stopRun').length, 1);
  release({ status: 'SUCCESS' });
  await first;
  assert.equal(h.document.querySelector('#client-select').disabled, false);
});

test('客户端表单：目录检查不通过拒绝保存；通过后新增客户端、设为当前并重新诊断', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  h.call('openClientEditor');
  assert.ok(isOpen(h, '#client-editor-modal'));
  assert.equal(d.querySelector('#client-editor-title').textContent, '添加客户端');
  assert.equal(d.querySelector('#delete-client').hidden, true);
  const form = d.querySelector('#client-form');
  form.elements.remark.value = '测试';
  form.elements.clientDirectory.value = '/opt/eas3';
  h.bridge.__results.inspectClient = { valid: false, message: '目录不可用' };
  await form.dispatch('submit');
  assert.equal(h.toast(), '目录不可用');
  assert.equal(h.bridge.__callsOf('saveConfig').length, 0);
  assert.ok(d.querySelector('#client-inspection').__classes.has('bad'));
  h.bridge.__results.inspectClient = { valid: true, clientDirectory: '/opt/eas3', detectedVersion: '8.6', versionSource: 'jar' };
  await form.dispatch('submit');
  assert.equal(h.toast(), '客户端已添加，下一步读取数据中心');
  const saved = lastConfig(h);
  assert.equal(saved.clients.length, 4);
  const created = saved.clients[3];
  assert.match(created.id, /^client-/);
  assert.equal(created.client_directory, '/opt/eas3');
  assert.equal(created.detected_version, '8.6');
  assert.equal(created.remark, '测试');
  assert.equal(created.desktop_file, null);
  assert.equal(saved.active_client_id, created.id);
  assert.ok(!isOpen(h, '#client-editor-modal'));
  assert.equal(d.querySelector('#client-select').innerHTML.split('<option').length - 1, 4);
  assert.equal(h.bridge.__lastCall('probeEnvironment').args[0], created.id);
  assert.equal(d.querySelector('#settings-active-client').textContent, '当前：测试 · EAS 8.6');
});

test('客户端表单：缺少备注或目录时拒绝', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const form = h.document.querySelector('#client-form');
  await form.dispatch('submit');
  assert.equal(h.toast(), '请填写客户端备注');
  form.elements.remark.value = 'x';
  await form.dispatch('submit');
  assert.equal(h.toast(), '请选择客户端目录，或在高级启动方式中指定启动器');
  assert.equal(h.bridge.__callsOf('saveConfig').length, 0);
});

test('删除客户端：有关联账号时拒绝；无关联时需两次点击确认后删除', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  const button = d.querySelector('#delete-client');
  h.call('openClientEditor', 'c2');
  assert.equal(button.hidden, false);
  await button.dispatch('click');
  assert.equal(h.toast(), '此客户端还有 1 个账号，请先删除或迁移账号');
  assert.equal(h.bridge.__callsOf('saveConfig').length, 0);
  h.call('openClientEditor', 'c3');
  assert.equal(d.querySelector('#client-editor-title').textContent, '编辑客户端');
  await button.dispatch('click');
  assert.equal(h.toast(), '再次点击“删除客户端”确认此操作');
  assert.equal(button.textContent, '再次点击删除');
  assert.ok(button.__classes.has('armed'));
  await button.dispatch('click');
  assert.equal(h.toast(), '客户端已删除');
  assert.deepEqual(plain(lastConfig(h).clients.map(client => client.id)), ['c1', 'c2']);
  assert.ok(!isOpen(h, '#client-editor-modal'));
  h.call('openClientEditor', 'c1');
  assert.equal(button.textContent, '删除客户端');
  assert.equal(button.__classes.has('armed'), false);
});

test('客户端管理：openClientManager 渲染客户端台账并支持使用/编辑入口', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => ready(bridge) });
  const d = h.document;
  h.call('openClientManager');
  assert.ok(isOpen(h, '#client-modal'));
  const list = d.querySelector('#client-manager-list').innerHTML;
  assert.match(list, /本机/);
  assert.match(list, /data-use-client="c1"/);
  assert.match(list, /data-edit-client="c2"/);
  assert.match(list, /当前/);
  h.call('closeClientManager');
  assert.ok(!isOpen(h, '#client-modal'));
});

test('账号表单：新增账号显式绑定当前客户端，密码只交给凭据存储', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.storeCredential = { stored: true }; } });
  const d = h.document;
  h.call('openAccountModal');
  assert.ok(isOpen(h, '#account-modal'));
  assert.equal(d.querySelector('#account-modal-title').textContent, '添加账号');
  assert.match(d.querySelector('#account-data-center').innerHTML, /value="D1"/);
  const form = d.querySelector('#account-form');
  form.elements.username.value = 'carol';
  form.elements.password.value = 'secret';
  assert.equal(form.elements.password.required, true);
  await form.dispatch('submit');
  const saved = lastConfig(h);
  const created = saved.accounts.find(account => account.username === 'carol');
  assert.equal(saved.accounts.length, 2);
  assert.equal(created.client_id, 'c2');
  assert.equal(created.data_center, 'D1');
  assert.equal(created.enabled, true);
  assert.equal(created.password_keyring_key, created.id);
  assert.equal(Object.hasOwn(created, 'password'), false);
  assert.deepEqual(plain(h.bridge.__lastCall('storeCredential').args), [created.id, 'secret']);
  assert.equal(h.toast(), '账号已添加，可以登录');
  assert.ok(!isOpen(h, '#account-modal'));
  assert.match(d.querySelector('#account-list').innerHTML, /密码已保存/);
  assert.equal(d.querySelector('#account-subtitle').textContent, '2 个账号 · 2 个参与登录');
});

test('账号表单：缺少用户名或数据中心时拒绝', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  h.call('openAccountModal');
  const form = h.document.querySelector('#account-form');
  await form.dispatch('submit');
  assert.equal(h.toast(), '请填写数据中心和用户名');
  assert.equal(h.bridge.__callsOf('saveConfig').length, 0);
});

test('删除账号：两次点击确认，删除凭据后提示结果', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.deleteCredential = { deleted: true }; } });
  const d = h.document;
  const button = d.querySelector('#delete-account');
  h.call('openAccountModal', 'a1');
  assert.equal(button.hidden, false);
  await button.dispatch('click');
  assert.equal(h.toast(), '再次点击“删除”确认此操作');
  assert.ok(button.__classes.has('armed'));
  assert.equal(h.bridge.__callsOf('deleteCredential').length, 0);
  await button.dispatch('click');
  assert.deepEqual(plain(h.bridge.__lastCall('deleteCredential').args), ['a1']);
  assert.equal(h.toast(), '账号已删除');
  assert.deepEqual(plain(lastConfig(h).accounts), []);
  assert.ok(!isOpen(h, '#account-modal'));
  const other = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.deleteCredential = { deleted: false, code: 'KEYRING_FAILED' }; } });
  other.call('openAccountModal', 'a1');
  await other.document.querySelector('#delete-account').dispatch('click');
  await other.document.querySelector('#delete-account').dispatch('click');
  assert.equal(other.toast(), '账号已删除；旧密码凭据未能清理');
});

test('账号启停开关：保存失败时回滚开关与启用状态', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: document => {
    const input = document.createElement('input');
    input.dataset.enabled = 'a1';
    document.__lists['[data-enabled]'] = [input];
    return { input };
  } });
  await h.call('checkCredentials');
  const input = h.registered.input;
  assert.equal(typeof input.onchange, 'function');
  h.bridge.__results.saveConfig = { valid: false, errors: ['配置文件只读'] };
  input.checked = false;
  await input.dispatch('change');
  assert.equal(h.toast(), '配置文件只读');
  assert.equal(input.checked, true);
  assert.equal(h.document.querySelector('#run-button').disabled, true);
});

test('数据中心：自动读取失败时打开手动添加弹窗；读取成功后写回客户端配置', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => ready(bridge) });
  const d = h.document;
  h.bridge.__results.discoverDataCenters = { ok: false, code: 'DATACENTER_CONFIG_NOT_FOUND', message: '未找到数据中心配置' };
  await h.call('refreshDataCenters');
  assert.equal(h.toast(), '未找到数据中心配置');
  assert.ok(isOpen(h, '#datacenter-modal'));
  assert.equal(d.querySelector('#datacenter-source').textContent, '读取失败');
  h.bridge.__results.discoverDataCenters = { ok: true, dataCenters: ['D2', 'D1'] };
  await h.call('refreshDataCenters');
  assert.equal(h.toast(), '已读取 2 个数据中心');
  assert.equal(d.querySelector('#datacenter-source').textContent, '2 个可用');
  assert.deepEqual(plain(lastConfig(h).clients.find(client => client.id === 'c2').data_centers), ['D2', 'D1']);
  assert.match(d.querySelector('#datacenter-list').innerHTML, /data-center="D2"/);
  assert.equal(d.querySelector('#setup-centers-state').textContent, '2 个可用');
});

test('数据中心：手动添加写入配置并关闭弹窗；没有客户端时改为引导添加客户端', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  h.call('openDatacenterModal');
  assert.ok(isOpen(h, '#datacenter-modal'));
  const form = h.document.querySelector('#datacenter-form');
  form.elements.name.value = 'D9';
  await form.dispatch('submit');
  assert.equal(h.toast(), '数据中心已添加');
  assert.deepEqual(plain(lastConfig(h).clients.find(client => client.id === 'c2').data_centers), ['D1', 'D9']);
  assert.ok(!isOpen(h, '#datacenter-modal'));
  const empty = await loadRenderer({ config: emptyConfig() });
  await empty.call('refreshDataCenters');
  assert.ok(isOpen(empty, '#client-editor-modal'));
  assert.equal(empty.bridge.__callsOf('discoverDataCenters').length, 0);
});

test('批量登录：环境就绪后启用按钮，按当前客户端与数据中心启动', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => {
    ready(bridge);
    bridge.__results.startFoundationRun = { status: 'SUCCESS', succeeded: 1, total: 1 };
  } });
  const d = h.document;
  assert.equal(d.querySelector('#run-button').disabled, false);
  assert.ok(d.querySelector('#setup-card').__classes.has('complete'));
  assert.equal(d.querySelector('#app-status').querySelector('span').textContent, '可以登录');
  assert.equal(d.querySelector('#setup-account-state').textContent, '1 个已就绪');
  assert.match(d.querySelector('#diagnostic-summary').innerHTML, /当前客户端已准备好/);
  assert.ok(d.querySelector('#diagnostic-summary').__classes.has('good'));
  assert.match(d.querySelector('#capability-list').innerHTML, /capability-row ok/);
  assert.match(d.querySelector('#capability-list').innerHTML, /显示/);
  await d.querySelector('#run-button').dispatch('click');
  assert.deepEqual(plain(h.bridge.__lastCall('startFoundationRun').args), [{ clientId: 'c2', dataCenter: 'D1' }]);
  assert.equal(h.toast(), '登录完成：1/1');
  assert.equal(d.querySelector('#run-button').textContent, '登录已启用账号');
});

test('批量登录：缺少密码的账号阻止启动并打开该账号', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => { bridge.__results.probeEnvironment = readyEnvironment; } });
  await h.call('runBatch');
  assert.equal(h.toast(), 'alice 还没有可用密码');
  assert.ok(isOpen(h, '#account-modal'));
  assert.equal(h.bridge.__callsOf('startFoundationRun').length, 0);
});

test('渲染转义：账号名与客户端备注含 HTML 时按文本输出', async () => {
  const config = fixtureConfig();
  config.accounts[0].username = '<img src=x onerror=1>';
  config.clients[1].remark = '<b>备用</b>';
  const h = await loadRenderer({ config });
  const list = h.document.querySelector('#account-list').innerHTML;
  assert.match(list, /&lt;img src=x onerror=1&gt;/);
  assert.doesNotMatch(list, /<img/);
  assert.match(h.document.querySelector('#client-select').innerHTML, /&lt;b&gt;备用&lt;\/b&gt;/);
  assert.doesNotMatch(h.document.querySelector('#client-select').innerHTML, /<b>/);
});

test('任务事件：写入日志与运行时间线；清空日志后显示占位', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  assert.equal(typeof h.bridge.__listener, 'function');
  h.bridge.__listener({ stage: 'START_CLIENT', status: 'RUNNING', attempt: 1, maxAttempts: 2, message: '启动中', timestamp: 1700000000000 });
  assert.match(d.querySelector('#terminal').innerHTML, /\[INFO\]/);
  assert.match(d.querySelector('#terminal').innerHTML, /启动 EAS/);
  assert.match(d.querySelector('#run-timeline').innerHTML, /<strong>启动 EAS<\/strong>/);
  assert.equal(d.querySelector('#run-timeline-summary').textContent, '正在执行 · 尝试 1/2 · 最近 1 个阶段事件');
  h.bridge.__listener({ stage: 'FAILED', status: 'FAILED', errorCode: 'WINDOW_MISSING', message: '窗口未出现', timestamp: 1700000001000 });
  assert.match(d.querySelector('#terminal').innerHTML, /\[WARN\]/);
  assert.match(d.querySelector('#terminal').innerHTML, /WINDOW_MISSING/);
  assert.match(d.querySelector('#run-timeline-summary').textContent, /^登录失败/);
  await d.querySelector('#clear-logs').dispatch('click');
  assert.match(d.querySelector('#terminal').innerHTML, /本次会话暂无日志/);
});

test('诊断：导出诊断包后更新状态并提示；读取失败时提示失败', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  h.bridge.__results.exportDiagnosticBundle = { exported: true, bytes: 2048 };
  await d.querySelector('#export-diagnostics').dispatch('click');
  assert.deepEqual(plain(h.bridge.__lastCall('exportDiagnosticBundle').args), ['c2']);
  assert.equal(h.toast(), '诊断包已导出');
  assert.match(d.querySelector('#diagnostic-export-state').textContent, /2 KB/);
  assert.equal(d.querySelector('#export-diagnostics').disabled, false);
  h.bridge.__results.exportDiagnosticBundle = { exported: false, canceled: false, message: 'EAS_HOME 未设置' };
  await d.querySelector('#export-diagnostics').dispatch('click');
  assert.equal(h.toast(), 'EAS_HOME 未设置');
});

test('登录容错设置：启动时回填，保存后写入 global 并重新诊断', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  assert.equal(d.querySelector('#login-timeout').value, 60);
  assert.equal(d.querySelector('#retry-count').value, 1);
  assert.equal(d.querySelector('#continue-on-error').checked, true);
  d.querySelector('#startup-timeout').value = '45';
  d.querySelector('#login-timeout').value = '30';
  d.querySelector('#retry-count').value = '2';
  d.querySelector('#poll-interval').value = '0.2';
  d.querySelector('#continue-on-error').checked = false;
  await d.querySelector('#save-settings').dispatch('click');
  assert.deepEqual(plain(lastConfig(h).global), { startup_timeout_seconds: 45, login_timeout_seconds: 30, poll_interval_seconds: 0.2, retry_count: 2, continue_on_error: false });
  assert.equal(h.toast(), '设置已保存');
  assert.equal(h.bridge.__callsOf('probeEnvironment').length, 2);
});

test('切换客户端：记住选择、更新当前客户端并重新诊断', async () => {
  const h = await loadRenderer({ config: fixtureConfig(), setup: (document, bridge) => {
    ready(bridge);
    const center = document.createElement('button');
    center.dataset.center = 'D1';
    document.__lists['[data-center]'] = [center];
    return { center };
  } });
  const d = h.document;
  const select = d.querySelector('#client-select');
  select.value = 'c1';
  await select.dispatch('change');
  assert.equal(lastConfig(h).active_client_id, 'c1');
  assert.equal(h.localStorage.getItem('eas-selected-datacenter:c1'), null);
  assert.equal(h.bridge.__lastCall('probeEnvironment').args[0], 'c1');
  assert.equal(d.querySelector('#active-client-label').textContent, '本机');
  assert.equal(d.querySelector('#settings-active-client').textContent, '当前：本机 · EAS 8.5');
  assert.equal(d.querySelector('#setup-summary').textContent, '客户端已就绪，下一步读取数据中心。');
  select.value = 'c2';
  await select.dispatch('change');
  assert.equal(lastConfig(h).active_client_id, 'c2');
  assert.match(d.querySelector('#datacenter-list').innerHTML, /data-center="D1"/);
  await h.registered.center.dispatch('click');
  assert.equal(h.localStorage.getItem('eas-selected-datacenter:c2'), 'D1');
});

test('主题切换：body.dark 状态与偏好持久化', async () => {
  const h = await loadRenderer({ config: fixtureConfig() });
  const d = h.document;
  await d.querySelector('#theme-button').dispatch('click');
  assert.ok(d.body.__classes.has('dark'));
  assert.equal(h.localStorage.getItem('eas-theme'), 'dark');
  await d.querySelector('#theme-button').dispatch('click');
  assert.equal(d.body.__classes.has('dark'), false);
  assert.equal(h.localStorage.getItem('eas-theme'), 'light');
});

test('静态契约：index.html 按顺序引用全部渲染脚本，脚本里用到的 #id 在页面中存在', () => {
  const order = scriptOrder();
  assert.equal(new Set(order).size, order.length);
  assert.equal(order[order.length - 1], 'app.js');
  assert.ok(order.indexOf('desktop-api.js') < order.indexOf('run-state.js'));
  for (const name of order) assert.ok(fs.existsSync(path.join(RENDERER, name)), `${name} 不存在`);
  const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  const dynamic = new Set(['empty-add-account']);
  for (const name of order) {
    const source = fs.readFileSync(path.join(RENDERER, name), 'utf8');
    for (const [, id] of source.matchAll(/\$\('#([a-z0-9-]+)'\)/g)) {
      assert.ok(ids.has(id) || dynamic.has(id), `${name} 引用了页面不存在的 #${id}`);
    }
  }
});
