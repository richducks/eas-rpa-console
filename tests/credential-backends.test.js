const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createKeyringCredentialStore, runCredentialTool } = require('../src/platform/shared');
const { createMacosAdapter, createMacosKeychainStore } = require('../src/platform/macos');

// 模拟 CLI：记录 spawn 参数与 stdin 输入，按脚本回放退出码/输出；respond=false 永不回应（测超时）。
function fakeCli(script, { respond = true } = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    const call = { command, args, options, input: null, killed: false };
    calls.push(call);
    child.stdin = new EventEmitter();
    child.stdin.end = data => { call.input = data; };
    child.stdout = new EventEmitter();
    child.kill = () => { call.killed = true; };
    if (respond) setImmediate(() => {
      const reply = script(call) || {};
      if (reply.error) { child.emit('error', Object.assign(new Error(reply.error), { code: reply.error })); return; }
      if (reply.stdout) child.stdout.emit('data', Buffer.from(reply.stdout, 'utf8'));
      child.emit('exit', reply.code ?? 0);
    });
    return child;
  };
  return { calls, spawnImpl };
}

test('无任何后端时安全失败：四个操作均 KEYRING_UNAVAILABLE，且绝不启动子进程或落明文', async () => {
  let spawned = 0;
  const store = createKeyringCredentialStore({ allowSecretTool: false, loadKeytarImpl: () => null, spawnImpl: () => { spawned += 1; throw new Error('不应调用'); } });
  assert.equal((await store.check('svc', 'k')).code, 'KEYRING_UNAVAILABLE');
  assert.equal((await store.get('svc', 'k')).code, 'KEYRING_UNAVAILABLE');
  const stored = await store.store('svc', 'k', 'p@ss');
  assert.equal(stored.stored, false);
  assert.equal(stored.code, 'KEYRING_UNAVAILABLE');
  assert.equal((await store.delete('svc', 'k')).code, 'KEYRING_UNAVAILABLE');
  assert.equal(spawned, 0);
});

test('keytar 可用时直接走 keytar，不触碰 CLI', async () => {
  const keytarCalls = [];
  const keytar = {
    getPassword: async (...args) => { keytarCalls.push(['get', ...args]); return 'stored-pw'; },
    setPassword: async (...args) => { keytarCalls.push(['set', ...args]); },
    deletePassword: async (...args) => { keytarCalls.push(['del', ...args]); return true; }
  };
  const cli = fakeCli(() => ({ code: 0 }));
  const store = createKeyringCredentialStore({ allowSecretTool: true, loadKeytarImpl: () => keytar, spawnImpl: cli.spawnImpl });
  assert.equal((await store.check('svc', 'k')).backend, 'keytar');
  assert.equal((await store.get('svc', 'k')).password, 'stored-pw');
  assert.equal((await store.store('svc', 'k', 'p@ss')).backend, 'keytar');
  assert.equal((await store.delete('svc', 'k')).deleted, true);
  assert.equal(cli.calls.length, 0);
  assert.equal(keytarCalls.length, 4);
});

test('Linux Secret Service（secret-tool）：密码只经 stdin，不进入命令行', async () => {
  const cli = fakeCli(call => ({ code: 0, stdout: call.args[0] === 'lookup' && call.args.includes('-w') ? '' : (call.args[0] === 'lookup' ? 'stored-pw\n' : '') }));
  const store = createKeyringCredentialStore({ allowSecretTool: true, loadKeytarImpl: () => null, spawnImpl: cli.spawnImpl });
  const password = 'P@ss-密码-123';
  const stored = await store.store('eascloud-rpa', 'acct-1', password, 'EAS 凭据');
  assert.deepEqual(stored, { stored: true, code: 'CREDENTIAL_STORED', backend: 'secret-tool' });
  const storeCall = cli.calls.at(-1);
  assert.equal(storeCall.command, 'secret-tool');
  assert.equal(storeCall.args.join(' ').includes(password), false, '密码不得出现在参数里');
  assert.equal(storeCall.input, password, '密码经 stdin 交给 secret-tool');
  assert.deepEqual(storeCall.args.slice(0, 3), ['store', '--label=EAS 凭据', 'service']);
  assert.equal((await store.check('eascloud-rpa', 'acct-1')).code, 'CREDENTIAL_AVAILABLE');
  assert.equal((await store.get('eascloud-rpa', 'acct-1')).password, 'stored-pw');
  assert.equal((await store.delete('eascloud-rpa', 'acct-1')).deleted, true);
  for (const call of cli.calls) assert.equal(call.args.join(' ').includes(password), false);
});

test('secret-tool 缺失 / 条目不存在 / 超时分别映射到安全结果码', async () => {
  const missing = createKeyringCredentialStore({ allowSecretTool: true, loadKeytarImpl: () => null, spawnImpl: fakeCli(() => ({ error: 'ENOENT' })).spawnImpl });
  assert.equal((await missing.check('s', 'k')).code, 'SECRET_TOOL_UNAVAILABLE');
  assert.equal((await missing.store('s', 'k', 'p')).code, 'SECRET_TOOL_UNAVAILABLE');
  const notFound = createKeyringCredentialStore({ allowSecretTool: true, loadKeytarImpl: () => null, spawnImpl: fakeCli(() => ({ code: 1 })).spawnImpl });
  assert.equal((await notFound.get('s', 'k')).code, 'CREDENTIAL_MISSING');
  assert.equal((await notFound.check('s', 'k')).code, 'CREDENTIAL_MISSING');
  const stalled = fakeCli(() => ({ code: 0 }), { respond: false });
  const result = await runCredentialTool('secret-tool', ['lookup'], { timeoutMs: 30, spawnImpl: stalled.spawnImpl });
  assert.equal(result.code, 'TIMEOUT');
  assert.equal(stalled.calls[0].killed, true, '超时只结束自己启动的子进程');
});

test('fallbackStore：keytar 不可用且不允许 secret-tool 时交给后备存储（macOS Keychain CLI）', async () => {
  const delegated = [];
  const fallbackStore = {
    check: async (...args) => { delegated.push(['check', ...args]); return { available: true, code: 'CREDENTIAL_AVAILABLE' }; },
    get: async (...args) => { delegated.push(['get', ...args]); return { available: true, password: 'pw' }; },
    store: async (...args) => { delegated.push(['store', ...args]); return { stored: true, code: 'CREDENTIAL_STORED' }; },
    delete: async (...args) => { delegated.push(['delete', ...args]); return { deleted: true, code: 'CREDENTIAL_DELETED' }; }
  };
  const store = createKeyringCredentialStore({ allowSecretTool: false, loadKeytarImpl: () => null, fallbackStore });
  await store.check('svc', 'k'); await store.get('svc', 'k'); await store.store('svc', 'k', 'pw', 'label'); await store.delete('svc', 'k');
  assert.deepEqual(delegated, [['check', 'svc', 'k'], ['get', 'svc', 'k'], ['store', 'svc', 'k', 'pw', 'label'], ['delete', 'svc', 'k']]);
});

test('macOS Keychain CLI：security 参数正确、密码经 stdin、退出码 44 → CREDENTIAL_MISSING、ENOENT → KEYCHAIN_UNAVAILABLE', async () => {
  const cli = fakeCli(call => (call.args[0] === 'find-generic-password' && call.args.includes('-w') ? { code: 0, stdout: 'stored-pw\n' } : { code: 0 }));
  const store = createMacosKeychainStore({ spawnImpl: cli.spawnImpl });
  assert.equal((await store.check('svc', 'k')).backend, 'keychain-cli');
  assert.deepEqual(cli.calls.at(-1).args, ['find-generic-password', '-s', 'svc', '-a', 'k']);
  assert.equal((await store.get('svc', 'k')).password, 'stored-pw');
  const password = 'P@ss-密码';
  const stored = await store.store('svc', 'k', password, 'EAS 凭据');
  assert.deepEqual(stored, { stored: true, code: 'CREDENTIAL_STORED', backend: 'keychain-cli' });
  const storeCall = cli.calls.at(-1);
  assert.deepEqual(storeCall.args, ['add-generic-password', '-U', '-s', 'svc', '-a', 'k', '-l', 'EAS 凭据', '-w']);
  assert.equal(storeCall.input, password);
  assert.equal(storeCall.args.join(' ').includes(password), false);
  assert.equal((await store.delete('svc', 'k')).deleted, true);

  const notFound = createMacosKeychainStore({ spawnImpl: fakeCli(() => ({ code: 44 })).spawnImpl });
  assert.equal((await notFound.check('svc', 'k')).code, 'CREDENTIAL_MISSING');
  assert.equal((await notFound.get('svc', 'k')).code, 'CREDENTIAL_MISSING');
  assert.equal((await notFound.store('svc', 'k', 'pw')).code, 'CREDENTIAL_STORE_FAILED');
  const unavailable = createMacosKeychainStore({ spawnImpl: fakeCli(() => ({ error: 'ENOENT' })).spawnImpl });
  assert.equal((await unavailable.get('svc', 'k')).code, 'KEYCHAIN_UNAVAILABLE');
  assert.equal((await unavailable.store('svc', 'k', 'pw')).stored, false);
  assert.equal((await createMacosKeychainStore({ spawnImpl: cli.spawnImpl }).store('svc', 'k', '')).code, 'PASSWORD_REQUIRED');

  const adapter = createMacosAdapter();
  for (const member of ['check', 'get', 'store', 'delete']) assert.equal(typeof adapter.credentials[member], 'function');
});
