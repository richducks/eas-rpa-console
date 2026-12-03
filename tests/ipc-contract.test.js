const test = require('node:test');
const assert = require('node:assert/strict');
const { CHANNELS, validateCall } = require('../src/core/ipc/contract');

const invalid = (channel, args, pattern) => assert.throws(() => validateCall(channel, args), error => error.code === 'IPC_INVALID_ARGS' && pattern.test(error.message));

test('契约覆盖全部渲染层通道，且每个通道都有效果分级', () => {
  const expected = ['environment:get', 'environment:probe', 'config:get', 'config:save', 'credentials:check', 'credentials:store', 'credentials:delete', 'credentials:reveal', 'app:paths', 'app:launch-mode', 'app:hide-window', 'diagnostics:preview', 'diagnostics:export', 'task:start-foundation', 'task:start-account', 'task:stop', 'datacenters:discover', 'client:inspect', 'eas-settings:get', 'eas-settings:save', 'client:open-settings', 'launcher:pick', 'client-directory:pick'];
  assert.deepEqual(Object.keys(CHANNELS).sort(), expected.sort());
  for (const spec of Object.values(CHANNELS)) assert.ok(spec.effect, '每个通道必须声明 effect');
  assert.deepEqual([...new Set(Object.values(CHANNELS).map(spec => spec.effect))].sort(), ['credential-store', 'dialog', 'launch-external', 'process-control', 'read', 'window', 'write-client-config', 'write-config']);
});

test('未知通道与非数组参数被拒绝', () => {
  assert.throws(() => validateCall('task:rm-rf', []), error => error.code === 'IPC_UNKNOWN_CHANNEL');
  invalid('task:stop', null, /array/);
});

test('无参通道忽略多余参数，只传递零个位置参数', () => {
  assert.deepEqual(validateCall('task:stop', ['多余']), []);
  assert.deepEqual(validateCall('launcher:pick', []), []);
});

test('可选 clientId 接受 undefined/null，拒绝非字符串与空串', () => {
  assert.deepEqual(validateCall('environment:probe', [undefined]), [null]);
  assert.deepEqual(validateCall('diagnostics:export', [null]), [null]);
  assert.deepEqual(validateCall('datacenters:discover', ['client-1']), ['client-1']);
  invalid('environment:probe', [123], /clientId/);
  invalid('environment:probe', ['  '], /clientId/);
  invalid('environment:probe', ['x'.repeat(201)], /clientId/);
});

test('必填 id 通道拒绝缺失、数字与对象', () => {
  invalid('credentials:check', [], /accountId/);
  invalid('credentials:reveal', [], /accountId/);
  invalid('task:start-account', [{ id: 'a' }], /accountId/);
  assert.deepEqual(validateCall('eas-settings:get', ['client-1']), ['client-1']);
});

test('config:save 要求普通对象并限制体积', () => {
  const config = { accounts: [], clients: [], global: {} };
  assert.deepEqual(validateCall('config:save', [config]), [config]);
  invalid('config:save', [null], /config/);
  invalid('config:save', [[]], /config/);
  invalid('config:save', ['{"a":1}'], /config/);
  invalid('config:save', [{ blob: 'x'.repeat(256 * 1024) }], /exceeds/);
});

test('credentials:store 只透传 accountId 与 password，且两者均为非空字符串', () => {
  const request = { accountId: 'acct-1', password: ' p@ss ', extra: 'ignored' };
  assert.deepEqual(validateCall('credentials:store', [request]), [{ accountId: 'acct-1', password: ' p@ss ' }]);
  invalid('credentials:store', [{ accountId: 'acct-1' }], /password/);
  invalid('credentials:store', [{ accountId: 'acct-1', password: '' }], /password/);
  invalid('credentials:store', [{ accountId: 'acct-1', password: 'x'.repeat(1025) }], /password/);
  invalid('credentials:store', [{ password: 'x' }], /accountId/);
  invalid('credentials:store', ['acct-1'], /request/);
});

test('task:start-foundation 接受字符串或只含字符串字段的对象', () => {
  assert.deepEqual(validateCall('task:start-foundation', ['生产中心']), ['生产中心']);
  assert.deepEqual(validateCall('task:start-foundation', [{ clientId: 'c', dataCenter: 'd' }]), [{ clientId: 'c', dataCenter: 'd' }]);
  invalid('task:start-foundation', [{ clientId: 1 }], /selection\.clientId/);
  invalid('task:start-foundation', [null], /selection/);
  invalid('task:start-foundation', [''], /selection/);
});

test('client:inspect 只接受绝对路径', () => {
  assert.deepEqual(validateCall('client:inspect', ['/home/user/kingdee/eas']), ['/home/user/kingdee/eas']);
  assert.deepEqual(validateCall('client:inspect', ['C:\\kingdee\\eas']), ['C:\\kingdee\\eas']);
  assert.deepEqual(validateCall('client:inspect', ['\\\\server\\share\\eas']), ['\\\\server\\share\\eas']);
  invalid('client:inspect', ['relative/path'], /absolute/);
  invalid('client:inspect', ['C:relative'], /absolute/);
  invalid('client:inspect', [42], /absolute/);
});

test('eas-settings:save 要求 clientId 字符串与 values 普通对象', () => {
  assert.deepEqual(validateCall('eas-settings:save', [{ clientId: 'c1', values: { server: 'x' } }]), [{ clientId: 'c1', values: { server: 'x' } }]);
  invalid('eas-settings:save', [{ clientId: 'c1' }], /values/);
  invalid('eas-settings:save', [{ clientId: 'c1', values: 'a=b' }], /values/);
  invalid('eas-settings:save', ['c1'], /request/);
});
