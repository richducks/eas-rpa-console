'use strict';
// S1-05 Automation Backend 契约：Java Swing Agent 与 Windows/macOS/Linux Accessibility 后端共用的
// 统一请求/响应、超时、取消、错误协议。S1 只落契约与 Mock；真实后端在 S2 按 ADR-0005 实现。
// 取消语义：协议层通过 isCancelled 轮询标记取消并立即返回 CANCELLED；后端可选自行响应 request.isCancelled。

const AUTOMATION_ERROR_CODES = Object.freeze({
  BACKEND_UNAVAILABLE: { retryable: true },
  TIMEOUT: { retryable: true },
  CANCELLED: { retryable: false },
  TARGET_LOST: { retryable: false },
  PERMISSION_DENIED: { retryable: false },
  OPERATION_FAILED: { retryable: false }
});

function automationError(code, message, { retryable, details } = {}) {
  const meta = AUTOMATION_ERROR_CODES[code] || AUTOMATION_ERROR_CODES.OPERATION_FAILED;
  return Object.assign(new Error(message || code), {
    code: AUTOMATION_ERROR_CODES[code] ? code : 'OPERATION_FAILED',
    retryable: retryable === undefined ? meta.retryable : Boolean(retryable),
    details: details || null
  });
}

function normalizeAutomationRequest(request = {}) {
  if (!request.operation || typeof request.operation !== 'string') {
    throw automationError('OPERATION_FAILED', 'AutomationRequest.operation 缺失', { retryable: false, details: { field: 'operation' } });
  }
  const target = request.target || {};
  const hasTarget = target.pid != null || target.windowId != null || target.title != null;
  if (!hasTarget) {
    throw automationError('OPERATION_FAILED', 'AutomationRequest.target 必须包含 pid/windowId/title 之一', { retryable: false, details: { field: 'target' } });
  }
  return {
    operation: request.operation,
    target: { pid: target.pid ?? null, windowId: target.windowId ?? null, title: target.title ?? null },
    params: request.params || {},
    timeoutMs: Number.isFinite(request.timeoutMs) && request.timeoutMs > 0 ? request.timeoutMs : 15000,
    backend: request.backend || null,
    isCancelled: request.isCancelled || null
  };
}

function normalizeAutomationResponse(raw, { backendId, durationMs }) {
  const ok = Boolean(raw && raw.ok);
  return {
    ok,
    code: raw?.code || (ok ? 'OPERATION_COMPLETED' : 'OPERATION_FAILED'),
    data: raw?.data ?? null,
    error: raw?.error ? { code: raw.error.code || 'OPERATION_FAILED', message: raw.error.message || '', retryable: Boolean(raw.error.retryable) } : null,
    durationMs,
    backend: backendId
  };
}

function validateAutomationBackend(backend) {
  const missing = [];
  if (typeof backend?.execute !== 'function') missing.push('execute(function)');
  if (!backend?.id) missing.push('id(value)');
  return { ok: missing.length === 0, missing };
}

function createAutomationExecutor({ backends, defaultTimeoutMs } = {}) {
  const list = Array.isArray(backends) ? backends : [backends].filter(Boolean);
  function selectBackend(request) {
    if (request.backend) return list.find(backend => backend.id === request.backend) || null;
    return list.find(backend => Array.isArray(backend.operations) && backend.operations.includes(request.operation))
      || list.find(backend => !Array.isArray(backend.operations)) || null;
  }
  return {
    backends: list,
    async execute(request, options = {}) {
      const normalized = normalizeAutomationRequest({ timeoutMs: defaultTimeoutMs, ...request });
      normalized.isCancelled = options.isCancelled || normalized.isCancelled;
      const backend = selectBackend(normalized);
      if (!backend || validateAutomationBackend(backend).missing.length) {
        throw automationError('BACKEND_UNAVAILABLE', `没有满足契约的后端可执行 ${normalized.operation}`, { details: { operation: normalized.operation } });
      }
      const startedAt = Date.now();
      return await new Promise((resolve, reject) => {
        let settled = false;
        let timeoutId = null;
        let cancelPollId = null;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          if (timeoutId) clearTimeout(timeoutId);
          if (cancelPollId) clearInterval(cancelPollId);
          fn(value);
        };
        timeoutId = setTimeout(() => {
          finish(reject, automationError('TIMEOUT', `后端 ${backend.id} 执行 ${normalized.operation} 超时（${normalized.timeoutMs}ms）`, { details: { operation: normalized.operation, timeoutMs: normalized.timeoutMs } }));
        }, normalized.timeoutMs);
        if (normalized.isCancelled) {
          cancelPollId = setInterval(() => {
            if (normalized.isCancelled()) finish(reject, automationError('CANCELLED', '任务已停止'));
          }, 50);
        }
        Promise.resolve()
          .then(() => backend.execute(normalized))
          .then(raw => finish(resolve, normalizeAutomationResponse(raw, { backendId: backend.id, durationMs: Date.now() - startedAt })))
          .catch(error => {
            const mapped = error && error.code && AUTOMATION_ERROR_CODES[error.code]
              ? error
              : automationError('OPERATION_FAILED', error?.message || '后端执行失败', { details: { backend: backend.id } });
            finish(reject, mapped);
          });
      });
    }
  };
}

function createMockAutomationBackend({ id = 'mock', operations, respond } = {}) {
  let calls = 0;
  return {
    id,
    operations,
    get callCount() { return calls; },
    async execute(request) {
      calls += 1;
      if (typeof respond === 'function') return respond(request, calls);
      return { ok: true, code: 'OPERATION_COMPLETED', data: { echo: request.operation, calls } };
    }
  };
}

module.exports = { AUTOMATION_ERROR_CODES, automationError, normalizeAutomationRequest, normalizeAutomationResponse, validateAutomationBackend, createAutomationExecutor, createMockAutomationBackend };
