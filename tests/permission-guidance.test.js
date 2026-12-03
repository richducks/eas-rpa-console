const test = require('node:test');
const assert = require('node:assert/strict');
const { detectPermissions, PERMISSION_STATUS } = require('../src/core/permission-guidance');
const { createPlatformAdapter } = require('../src/platform');

function byPermission(items, permission) { return items.find(item => item.permission === permission); }

const linuxFull = {
  platform: createPlatformAdapter('linux', {}),
  environment: { tools: { java: true, 'secret-tool': true, wmctrl: true, xwininfo: true, xprop: true, atspi: true, dogtail: false } }
};

test('权限状态词表受限', () => {
  assert.deepEqual([...PERMISSION_STATUS], ['ok', 'missing', 'unverified', 'not-required']);
});

test('Linux 全量就绪：四项权限全部 ok 且无授权动作', () => {
  const items = detectPermissions(linuxFull);
  for (const item of items) {
    assert.equal(item.status, 'ok', item.permission);
    assert.equal(item.canAutoGrant, false);
    assert.deepEqual(item.guidance, []);
  }
  assert.deepEqual(items.map(item => item.permission), ['accessibility', 'credential-store', 'window-control', 'java']);
});

test('Linux 缺工具：逐项给出解释与引导，永不自动授权', () => {
  const items = detectPermissions({
    platform: linuxFull.platform,
    environment: { tools: { java: false, 'secret-tool': false, wmctrl: false, xwininfo: false, xprop: false, atspi: false, dogtail: false } }
  });
  for (const item of items) {
    assert.equal(item.status, 'missing', item.permission);
    assert.equal(item.canAutoGrant, false);
    assert.ok(item.explanation.length > 0, `${item.permission} 缺解释`);
    assert.ok(item.guidance.length > 0, `${item.permission} 缺引导步骤`);
    assert.equal(typeof item.guidance[0], 'string');
  }
  assert.match(byPermission(items, 'accessibility').guidance[0], /at-spi|AT-SPI/);
  assert.match(byPermission(items, 'window-control').guidance[0], /wmctrl/);
  assert.match(byPermission(items, 'java').guidance[0], /openjdk|clientjdk/);
});

test('Windows：辅助功能与窗口控制为 not-required，凭据为 DPAPI', () => {
  const items = detectPermissions({
    platform: createPlatformAdapter('win32', {}),
    environment: { tools: { 'java.exe': true, 'powershell.exe': true, atspi: false, dogtail: false } }
  });
  assert.equal(byPermission(items, 'accessibility').status, 'not-required');
  assert.equal(byPermission(items, 'window-control').status, 'not-required');
  assert.equal(byPermission(items, 'credential-store').status, 'ok');
  assert.equal(byPermission(items, 'java').status, 'ok');
});

test('macOS：未验收项显式标记 unverified 而不是冒充可用', () => {
  const items = detectPermissions({
    platform: createPlatformAdapter('darwin', {}),
    environment: { tools: { java: true } }
  });
  assert.equal(byPermission(items, 'accessibility').status, 'unverified');
  assert.equal(byPermission(items, 'credential-store').status, 'unverified');
});

test('Java 未探测时保持 unverified 不猜测', () => {
  const items = detectPermissions({ platform: linuxFull.platform, environment: { tools: {} } });
  assert.equal(byPermission(items, 'java').status, 'unverified');
});
