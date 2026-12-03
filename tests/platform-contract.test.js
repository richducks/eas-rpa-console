const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlatformAdapter } = require('../src/platform');
const { assertPlatformAdapter } = require('../src/core/ports/platform-ports');

// S1-07：同一套契约测试验证三平台适配器。
// 结构断言在任何主机上运行；依赖真实平台环境的行为断言仅在适配器与宿主平台一致时执行，
// 其余情况收集为 { adapter, behavior, reason: 'NON_NATIVE_HOST' } 显式标记未验证，不以 Mock 代替实机证据。

const RAW_PLATFORMS = [
  { raw: 'win32', adapter: 'windows', flags: { isWindows: true, isLinux: false, isMac: false } },
  { raw: 'linux', adapter: 'linux', flags: { isWindows: false, isLinux: true, isMac: false } },
  { raw: 'darwin', adapter: 'macos', flags: { isWindows: false, isLinux: false, isMac: true } },
  { raw: 'sunos', adapter: 'sunos', flags: { isWindows: false, isLinux: false, isMac: false } }
];

const PATHS = {
  windows: { startupScriptName: 'client.bat', javaExecutableName: 'java.exe', classPathDelimiter: ';' },
  linux: { startupScriptName: 'client.sh', javaExecutableName: 'java', classPathDelimiter: ':' },
  macos: { startupScriptName: 'client.sh', javaExecutableName: 'java', classPathDelimiter: ':' },
  sunos: { startupScriptName: 'client.sh', javaExecutableName: 'java', classPathDelimiter: ':' }
};

const unverified = [];

function adapterFor(entry) { return createPlatformAdapter(entry.raw, {}); }

test('identity 标志矩阵：每个适配器只声明自己的平台', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    assert.equal(adapter.id, entry.adapter);
    assert.equal(adapter.rawPlatform, entry.raw);
    for (const [flag, expected] of Object.entries(entry.flags)) {
      assert.equal(adapter[flag], expected, `${entry.adapter}.${flag} 应为 ${expected}`);
    }
  }
});

test('paths-files 契约：脚本名、Java 可执行名与 classpath 分隔符按平台固定', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    for (const [key, expected] of Object.entries(PATHS[entry.adapter])) {
      assert.equal(adapter[key], expected, `${entry.adapter}.${key}`);
    }
    assert.ok(Array.isArray(adapter.launcherFilter.extensions) && adapter.launcherFilter.extensions.length > 0);
  }
});

test('process-lifecycle 与 credentials 端口结构完整', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    for (const member of ['spawnProcess', 'runTool', 'isProcessAlive', 'processIdentity', 'stopProcess', 'descendants']) {
      assert.equal(typeof adapter[member], 'function', `${entry.adapter}.${member}`);
    }
    for (const member of ['check', 'get', 'store', 'delete']) {
      assert.equal(typeof adapter.credentials[member], 'function', `${entry.adapter}.credentials.${member}`);
    }
  }
});

test('client-discovery 契约：commandProbe/wrapStartupScript 返回规格形状', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    const probe = adapter.commandProbe(adapter.environmentCommands[0]);
    assert.equal(typeof probe.executable, 'string');
    assert.ok(Array.isArray(probe.args));
    const wrapped = adapter.wrapStartupScript(`/eas/client/bin/${adapter.startupScriptName}`);
    assert.equal(typeof wrapped.executable, 'string');
    assert.ok(wrapped.args.includes(`/eas/client/bin/${adapter.startupScriptName}`));
  }
});

test('permission-probe 契约：environmentCommands 为命令名数组', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    assert.ok(Array.isArray(adapter.environmentCommands) && adapter.environmentCommands.every(item => typeof item === 'string'));
    assert.equal(typeof adapter.probeAccessibility, 'function');
    assert.equal(typeof adapter.detectSession, 'function');
  }
});

test('window-focus 契约：loginVerificationMode 取值受限，findLoginWindow 为函数', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    assert.ok(['agent', 'window-close'].includes(adapter.loginVerificationMode), `${entry.adapter}.loginVerificationMode`);
    assert.equal(typeof adapter.findLoginWindow, 'function');
  }
  assert.equal(adapterFor(RAW_PLATFORMS[0]).loginVerificationMode, 'agent');
  assert.equal(adapterFor(RAW_PLATFORMS[1]).loginVerificationMode, 'window-close');
});

test('diagnostics 契约：describeCapabilities 返回能力卡片数组', () => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    const items = adapter.describeCapabilities({ session: { type: adapter.sessionType }, tools: {}, launcher: { parsed: false } });
    assert.ok(Array.isArray(items) && items.length > 0, `${entry.adapter} 能力卡片为空`);
    for (const item of items) {
      assert.equal(typeof item.id, 'string');
      assert.equal(typeof item.available, 'boolean');
      assert.equal(typeof item.status, 'string');
    }
  }
});

test('行为验证（仅原生宿主执行）：detectSession 返回会话证据', async t => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    if (adapter.rawPlatform !== process.platform) {
      unverified.push({ adapter: entry.adapter, behavior: 'detectSession', reason: 'NON_NATIVE_HOST' });
      continue;
    }
    const session = await adapter.detectSession();
    assert.equal(typeof session.type, 'string');
    assert.ok(session.type.length > 0, `${entry.adapter} 会话类型为空`);
    assert.ok(session.evidence && typeof session.evidence === 'object');
  }
});

test('行为验证（仅原生宿主执行）：commandExists 探测首个环境命令', async t => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    if (adapter.rawPlatform !== process.platform) {
      unverified.push({ adapter: entry.adapter, behavior: 'commandExists', reason: 'NON_NATIVE_HOST' });
      continue;
    }
    const exists = await adapter.commandExists(adapter.environmentCommands[0]);
    assert.equal(typeof exists, 'boolean');
  }
});

test('行为验证（仅原生宿主执行）：credentials.check 只读探测返回原因码', async t => {
  for (const entry of RAW_PLATFORMS) {
    const adapter = adapterFor(entry);
    if (adapter.rawPlatform !== process.platform) {
      unverified.push({ adapter: entry.adapter, behavior: 'credentials.check', reason: 'NON_NATIVE_HOST' });
      continue;
    }
    const result = await adapter.credentials.check('eas-rpa-contract-test', 'nonexistent-key');
    assert.equal(result.available, false);
    assert.match(result.code, /^[A-Z][A-Z0-9_]+$/, `${entry.adapter} 凭据原因码格式`);
  }
});

test('缺实机行为已显式登记为未验证（不静默、不伪造）', () => {
  assert.ok(Array.isArray(unverified));
  for (const item of unverified) {
    assert.equal(item.reason, 'NON_NATIVE_HOST');
  }
  console.log(`[S1-07] 未验证行为 ${unverified.length} 项：${unverified.map(item => `${item.adapter}/${item.behavior}`).join(', ')}`);
});
