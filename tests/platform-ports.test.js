const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlatformAdapter } = require('../src/platform');
const { PORT_DEFINITIONS, validatePlatformAdapter, assertPlatformAdapter } = require('../src/core/ports/platform-ports');

test('四个平台适配器满足 Platform Ports 契约', () => {
  for (const raw of ['win32', 'linux', 'darwin', 'sunos']) {
    const adapter = createPlatformAdapter(raw, {});
    const result = validatePlatformAdapter(adapter);
    assert.deepEqual(result.missing, [], `${raw} 缺失契约成员：${JSON.stringify(result.missing)}`);
    assert.equal(result.ok, true);
    assertPlatformAdapter(adapter, raw);
  }
});

test('可选成员缺失不影响契约通过（按原因码显式表达不支持）', () => {
  const adapter = createPlatformAdapter('darwin', {});
  const result = validatePlatformAdapter(adapter);
  assert.equal(result.ok, true);
  assert.ok(Array.isArray(result.optionalMissing));
});

test('不满足契约的适配器会被拒绝并给出缺失清单', () => {
  const broken = { id: 'fake', credentials: {} };
  const result = validatePlatformAdapter(broken);
  assert.equal(result.ok, false);
  assert.ok(result.missing.some(item => item.port === 'process-lifecycle' && item.name === 'stopProcess'));
  assert.ok(result.missing.some(item => item.port === 'credentials' && item.name === 'get' && item.container === 'credentials'));
  assert.throws(() => assertPlatformAdapter(broken), error => error.code === 'PLATFORM_PORT_CONTRACT_VIOLATION');
});

test('契约覆盖路线图要求的端口域', () => {
  const ports = PORT_DEFINITIONS.map(definition => definition.port);
  for (const required of ['identity', 'client-discovery', 'process-lifecycle', 'credentials', 'paths-files', 'permission-probe', 'window-focus', 'diagnostics']) {
    assert.ok(ports.includes(required), `缺少端口 ${required}`);
  }
});
