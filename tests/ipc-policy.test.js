const test = require('node:test');
const assert = require('node:assert/strict');
const { createSenderPolicy } = require('../src/core/ipc/sender-policy');
const { registerIpc } = require('../src/core/ipc/register');

const ENTRY = 'file:///app/src/renderer/index.html';

function fakeWebContents({ id = 1, destroyed = false } = {}) {
  const listeners = new Map();
  return {
    id,
    isDestroyed: () => destroyed,
    once: (name, listener) => listeners.set(name, listener),
    emitOnce: name => listeners.get(name)?.(),
    mainFrame: { frameTreeNodeId: 10, url: ENTRY }
  };
}

const eventFor = (sender, frame = sender.mainFrame) => ({ sender, senderFrame: frame });

test('已登记窗口的主框架且 URL 为入口页时放行（含 # 片段）', () => {
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  const sender = fakeWebContents();
  policy.trust(sender);
  assert.equal(policy.authorize(eventFor(sender)), null);
  assert.equal(policy.authorize(eventFor(sender, { frameTreeNodeId: 10, url: `${ENTRY}#settings` })), null);
  assert.equal(policy.trustedCount, 1);
});

test('未登记、已销毁或来源不明的 sender 被拒绝', () => {
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  assert.equal(policy.authorize(eventFor(fakeWebContents())).code, 'IPC_UNTRUSTED_SENDER');
  const sender = fakeWebContents();
  policy.trust(sender);
  sender.isDestroyed = () => true;
  assert.equal(policy.authorize(eventFor(sender)).reason, 'sender-not-registered');
  assert.equal(policy.authorize(undefined).code, 'IPC_UNTRUSTED_SENDER');
  assert.equal(policy.authorize({ sender: {}, senderFrame: {} }).code, 'IPC_UNTRUSTED_SENDER');
});

test('子框架、URL 不符或框架已消失的调用被拒绝', () => {
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  const sender = fakeWebContents();
  policy.trust(sender);
  assert.equal(policy.authorize(eventFor(sender, { frameTreeNodeId: 11, url: ENTRY })).reason, 'not-main-frame');
  assert.equal(policy.authorize(eventFor(sender, { frameTreeNodeId: 10, url: 'file:///app/src/renderer/evil.html' })).reason, 'unexpected-frame-url');
  assert.equal(policy.authorize(eventFor(sender, { frameTreeNodeId: 10, url: 'https://example.com/' })).reason, 'unexpected-frame-url');
  assert.equal(policy.authorize(eventFor(sender, null)).reason, 'not-main-frame');
});

test('窗口销毁后自动从信任列表移除', () => {
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  const sender = fakeWebContents();
  policy.trust(sender);
  sender.emitOnce('destroyed');
  assert.equal(policy.trustedCount, 0);
  assert.equal(policy.authorize(eventFor(sender)).code, 'IPC_UNTRUSTED_SENDER');
});

function fakeIpcMain() {
  const handlers = new Map();
  return {
    handle: (channel, handler) => handlers.set(channel, handler),
    invoke: (channel, event, ...args) => handlers.get(channel)(event, ...args)
  };
}

test('注册器：被拒绝的调用不触达处理器，异常携带原因码，且上报不含参数', async () => {
  const ipcMain = fakeIpcMain();
  const rejected = [];
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  const sender = fakeWebContents();
  policy.trust(sender);
  const handle = registerIpc({ ipcMain, policy, onRejected: entry => rejected.push(entry) });
  let reached = 0;
  handle('credentials:store', () => { reached += 1; return { stored: true }; });

  await assert.rejects(ipcMain.invoke('credentials:store', eventFor(fakeWebContents()), { accountId: 'a', password: 'TOP-SECRET' }), error => error.code === 'IPC_UNTRUSTED_SENDER');
  await assert.rejects(ipcMain.invoke('credentials:store', eventFor(sender), { accountId: 'a', password: '' }), error => error.code === 'IPC_INVALID_ARGS');
  assert.equal(reached, 0);
  assert.equal(rejected.length, 2);
  assert.deepEqual(rejected.map(entry => entry.code), ['IPC_UNTRUSTED_SENDER', 'IPC_INVALID_ARGS']);
  assert.equal(JSON.stringify(rejected).includes('TOP-SECRET'), false);

  const result = await ipcMain.invoke('credentials:store', eventFor(sender), { accountId: 'a', password: 'TOP-SECRET', extra: 1 });
  assert.deepEqual(result, { stored: true });
  assert.equal(reached, 1);
});

test('注册器：处理器收到的是契约规范化后的参数，未知通道在注册时即报错', async () => {
  const ipcMain = fakeIpcMain();
  const policy = createSenderPolicy({ expectedUrl: ENTRY });
  const sender = fakeWebContents();
  policy.trust(sender);
  const handle = registerIpc({ ipcMain, policy });
  assert.throws(() => handle('task:rm-rf', () => {}), /IPC_UNKNOWN_CHANNEL/);
  assert.throws(() => handle('task:stop', 'not-a-function'), /must be a function/);
  let received;
  handle('eas-settings:save', (_event, request) => { received = request; });
  await ipcMain.invoke('eas-settings:save', eventFor(sender), { clientId: 'c1', values: { a: 1 }, rogue: 'x' });
  assert.deepEqual(received, { clientId: 'c1', values: { a: 1 } });
});
