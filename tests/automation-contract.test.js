const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AUTOMATION_ERROR_CODES,
  automationError,
  normalizeAutomationRequest,
  validateAutomationBackend,
  createAutomationExecutor,
  createMockAutomationBackend
} = require('../src/core/automation/backend-contract');

const target = { pid: 4321, title: 'EAS 登录' };

test('错误分类表覆盖协议要求的六类错误', () => {
  for (const code of ['BACKEND_UNAVAILABLE', 'TIMEOUT', 'CANCELLED', 'TARGET_LOST', 'PERMISSION_DENIED', 'OPERATION_FAILED']) {
    assert.ok(AUTOMATION_ERROR_CODES[code], `缺少错误码 ${code}`);
  }
});

test('请求归一化：默认超时、目标字段、非法请求被拒绝', () => {
  const normalized = normalizeAutomationRequest({ operation: 'read_tree', target });
  assert.equal(normalized.timeoutMs, 15000);
  assert.deepEqual(normalized.target, { pid: 4321, windowId: null, title: 'EAS 登录' });
  assert.deepEqual(normalized.params, {});
  assert.throws(() => normalizeAutomationRequest({ target }), error => error.code === 'OPERATION_FAILED');
  assert.throws(() => normalizeAutomationRequest({ operation: 'read_tree' }), error => error.code === 'OPERATION_FAILED');
});

test('automationError 保留合法错误码并给出重试语义', () => {
  const error = automationError('TARGET_LOST', '进程已退出');
  assert.equal(error.code, 'TARGET_LOST');
  assert.equal(error.retryable, false);
  assert.equal(automationError('TIMEOUT').retryable, true);
  assert.equal(automationError('NOT_A_CODE').code, 'OPERATION_FAILED');
});

test('Mock 后端往返：响应形状完整', async () => {
  const executor = createAutomationExecutor({ backends: [createMockAutomationBackend({ id: 'mock-agent', operations: ['read_tree'] })] });
  const response = await executor.execute({ operation: 'read_tree', target, timeoutMs: 500 });
  assert.equal(response.ok, true);
  assert.equal(response.code, 'OPERATION_COMPLETED');
  assert.equal(response.backend, 'mock-agent');
  assert.equal(typeof response.durationMs, 'number');
  assert.equal(response.error, null);
});

test('超时被强制执行并返回 TIMEOUT', async () => {
  const slow = { id: 'slow', async execute() { await new Promise(resolve => setTimeout(resolve, 500)); return { ok: true }; } };
  const executor = createAutomationExecutor({ backends: [slow] });
  await assert.rejects(() => executor.execute({ operation: 'fill_form', target, timeoutMs: 80 }),
    error => error.code === 'TIMEOUT' && error.retryable === true);
});

test('取消轮询生效并返回 CANCELLED', async () => {
  const executor = createAutomationExecutor({
    backends: [{ id: 'never', async execute() { await new Promise(resolve => setTimeout(resolve, 400)); return { ok: true }; } }]
  });
  await assert.rejects(() => executor.execute({ operation: 'click', target, timeoutMs: 5000 }, { isCancelled: () => true }),
    error => error.code === 'CANCELLED' && error.retryable === false);
});

test('无可用后端时报 BACKEND_UNAVAILABLE', async () => {
  const executor = createAutomationExecutor({ backends: [] });
  await assert.rejects(() => executor.execute({ operation: 'read_tree', target }), error => error.code === 'BACKEND_UNAVAILABLE');
});

test('后端抛出协议错误码时原样保留', async () => {
  const failing = { id: 'failing', async execute() { throw automationError('PERMISSION_DENIED', '辅助功能未授权'); } };
  const executor = createAutomationExecutor({ backends: [failing] });
  await assert.rejects(() => executor.execute({ operation: 'read_tree', target }),
    error => error.code === 'PERMISSION_DENIED' && error.retryable === false);
});

test('后端抛出未知错误时归一为 OPERATION_FAILED', async () => {
  const failing = { id: 'failing', async execute() { throw new TypeError('boom'); } };
  const executor = createAutomationExecutor({ backends: [failing] });
  await assert.rejects(() => executor.execute({ operation: 'read_tree', target }), error => error.code === 'OPERATION_FAILED');
});

test('按 operation 选择后端；显式 backend 优先', async () => {
  const agent = createMockAutomationBackend({ id: 'java-swing-agent', operations: ['fill_login_form'] });
  const atspi = createMockAutomationBackend({ id: 'linux-atspi', operations: ['read_tree'] });
  const executor = createAutomationExecutor({ backends: [agent, atspi] });
  const viaAgent = await executor.execute({ operation: 'fill_login_form', target });
  const viaAtspi = await executor.execute({ operation: 'read_tree', target });
  assert.equal(viaAgent.backend, 'java-swing-agent');
  assert.equal(viaAtspi.backend, 'linux-atspi');
  await assert.rejects(() => executor.execute({ operation: 'unknown_op', target, backend: 'nope' }),
    error => error.code === 'BACKEND_UNAVAILABLE');
});

test('后端结构校验：缺 execute 或 id 不满足契约', () => {
  assert.equal(validateAutomationBackend({ id: 'a', execute() {} }).ok, true);
  const result = validateAutomationBackend({});
  assert.equal(result.ok, false);
  assert.ok(result.missing.some(item => item.startsWith('execute')));
  assert.ok(result.missing.some(item => item.startsWith('id')));
});
