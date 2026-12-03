const test = require('node:test');
const assert = require('node:assert/strict');
const { CAPABILITY_LEVELS, buildPlatformCapabilities } = require('../src/core/platform-capabilities');
const { createPlatformAdapter } = require('../src/platform');

const linuxEnvironment = {
  system: { platform: 'Linux 6.14', architecture: 'x64', hostname: 'host' },
  session: { type: 'x11', evidence: {} },
  tools: { java: true, 'secret-tool': true, wmctrl: true, atspi: true, dogtail: false },
  launcher: { configured: true, parsed: true, source: '/opt/eas/client/bin/client.sh', clientId: 'client-a' },
  capabilities: [{ id: 'process', available: true }]
};

test('能力级别词表受限', () => {
  assert.deepEqual([...CAPABILITY_LEVELS], ['available', 'degraded', 'unavailable', 'unknown']);
});

test('Linux 全量证据下核心维度均为可用', () => {
  const model = buildPlatformCapabilities({ environment: linuxEnvironment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.platform, 'linux');
  assert.equal(model.executionMode, 'local');
  assert.equal(model.remoteReserved, true);
  assert.equal(model.dimensions.os.level, 'available');
  assert.equal(model.dimensions.arch.reasonCode, 'ARCH_DETECTED');
  assert.equal(model.dimensions.desktopSession.level, 'available');
  assert.equal(model.dimensions.desktopSession.reasonCode, 'SESSION_DETECTED');
  assert.equal(model.dimensions.easClient.level, 'available');
  assert.equal(model.dimensions.easClient.reasonCode, 'CLIENT_LAUNCHER_READY');
  assert.equal(model.dimensions.java.level, 'available');
  assert.equal(model.dimensions.accessibility.level, 'available');
  assert.equal(model.dimensions.accessibility.reasonCode, 'ACCESSIBILITY_BACKEND_READY');
  assert.equal(model.dimensions.credentialStore.reasonCode, 'SECRET_SERVICE_AVAILABLE');
  assert.equal(model.dimensions.executionMode.reasonCode, 'LOCAL_EXECUTOR_ACTIVE');
});

test('未验证的 Attach 显式标记降级而不是宣称可用', () => {
  const model = buildPlatformCapabilities({ environment: linuxEnvironment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.dimensions.attach.level, 'degraded');
  assert.equal(model.dimensions.attach.reasonCode, 'ATTACH_RUNTIME_UNVERIFIED');
  assert.equal(model.dimensions.attach.runtimeVerified, false);
});

test('Java 缺失时 Attach 与 Java 显式不可用', () => {
  const environment = { ...linuxEnvironment, tools: { ...linuxEnvironment.tools, java: false } };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.dimensions.java.level, 'unavailable');
  assert.equal(model.dimensions.java.reasonCode, 'JAVA_COMMAND_MISSING');
  assert.equal(model.dimensions.attach.level, 'unavailable');
  assert.equal(model.dimensions.attach.reasonCode, 'JAVA_COMMAND_MISSING');
});

test('Java 未探测时保持未知而不是猜测', () => {
  const environment = { ...linuxEnvironment, tools: {} };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.dimensions.java.level, 'unknown');
  assert.equal(model.dimensions.java.reasonCode, 'JAVA_NOT_PROBED');
  assert.equal(model.dimensions.attach.level, 'unknown');
});

test('Linux 缺少辅助功能工具时显式报告工具缺失', () => {
  const environment = { ...linuxEnvironment, tools: { ...linuxEnvironment.tools, atspi: false, dogtail: false }, session: { type: 'wayland', evidence: {} } };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.dimensions.accessibility.level, 'unavailable');
  assert.equal(model.dimensions.accessibility.reasonCode, 'ACCESSIBILITY_TOOLS_MISSING');
});

test('Windows 走 Agent 主路径，凭据为 DPAPI', () => {
  const environment = {
    system: { platform: 'Windows_NT 10.0', architecture: 'x64' },
    session: { type: 'windows', evidence: {} },
    tools: { 'java.exe': true, 'powershell.exe': true, atspi: false, dogtail: false },
    launcher: { configured: false, parsed: false },
    capabilities: []
  };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('win32', {}) });
  assert.equal(model.dimensions.accessibility.level, 'unavailable');
  assert.equal(model.dimensions.accessibility.reasonCode, 'ACCESSIBILITY_AGENT_PATH_INSTEAD');
  assert.equal(model.dimensions.credentialStore.level, 'available');
  assert.equal(model.dimensions.credentialStore.reasonCode, 'WINDOWS_DPAPI_STORE');
  assert.equal(model.dimensions.easClient.level, 'unavailable');
  assert.equal(model.dimensions.easClient.reasonCode, 'CLIENT_NOT_CONFIGURED');
  assert.equal(model.dimensions.java.reasonCode, 'JAVA_COMMAND_FOUND');
});

test('客户端已配置但启动器解析失败时为降级并携带原因', () => {
  const environment = { ...linuxEnvironment, launcher: { configured: true, parsed: false, error: '启动器未找到' } };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('linux', {}) });
  assert.equal(model.dimensions.easClient.level, 'degraded');
  assert.equal(model.dimensions.easClient.reasonCode, 'CLIENT_LAUNCHER_UNRESOLVED');
  assert.equal(model.dimensions.easClient.detail, '启动器未找到');
});

test('macOS 凭据存储按缺实机验收降级，未知会话保持未知', () => {
  const environment = { ...linuxEnvironment, session: { type: 'unknown', evidence: {} } };
  const model = buildPlatformCapabilities({ environment, platform: createPlatformAdapter('darwin', {}) });
  assert.equal(model.dimensions.credentialStore.level, 'degraded');
  assert.equal(model.dimensions.credentialStore.reasonCode, 'KEYCHAIN_UNVERIFIED');
  assert.equal(model.dimensions.desktopSession.level, 'unknown');
  assert.equal(model.dimensions.desktopSession.reasonCode, 'SESSION_TYPE_UNKNOWN');
});

test('所有维度级别都在受限词表内', () => {
  for (const raw of ['win32', 'linux', 'darwin', 'sunos']) {
    const model = buildPlatformCapabilities({ environment: linuxEnvironment, platform: createPlatformAdapter(raw, {}) });
    for (const [name, entry] of Object.entries(model.dimensions)) {
      assert.ok(CAPABILITY_LEVELS.includes(entry.level), `${raw}.${name} 级别非法`);
      assert.match(entry.reasonCode, /^[A-Z][A-Z0-9_]+$/, `${raw}.${name} 原因码格式非法`);
    }
  }
});
