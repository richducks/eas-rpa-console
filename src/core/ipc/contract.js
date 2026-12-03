// IPC 通道契约（S2-10）：每个通道声明效果级别与参数结构校验；校验函数返回规范化后的位置参数数组。
// 校验只看结构与长度，不做业务判断（账号是否存在等由处理器决定），避免契约与业务规则两处漂移。

const ID_MAX_LENGTH = 200;
const PASSWORD_MAX_LENGTH = 1024;
const PATH_MAX_LENGTH = 4096;
const PAYLOAD_MAX_BYTES = 256 * 1024;

class IpcError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = 'IpcError';
    this.code = code;
  }
}

const IPC_ERROR_CODES = Object.freeze(['IPC_UNTRUSTED_SENDER', 'IPC_INVALID_ARGS', 'IPC_UNKNOWN_CHANNEL']);

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const isBoundedString = (value, maxLength) => typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;

function requireId(value, label = 'id') {
  if (!isBoundedString(value, ID_MAX_LENGTH)) throw new IpcError('IPC_INVALID_ARGS', `${label} must be a non-empty string (<= ${ID_MAX_LENGTH} chars)`);
  return value;
}

function requirePlainObject(value, label) {
  if (!isPlainObject(value)) throw new IpcError('IPC_INVALID_ARGS', `${label} must be a plain object`);
  if (JSON.stringify(value).length > PAYLOAD_MAX_BYTES) throw new IpcError('IPC_INVALID_ARGS', `${label} exceeds ${PAYLOAD_MAX_BYTES} bytes`);
  return value;
}

const none = () => [];
const optionalId = ([value]) => [(value === undefined || value === null) ? null : requireId(value, 'clientId')];
const requiredId = ([value], label = 'id') => [requireId(value, label)];

const CHANNELS = Object.freeze({
  'environment:get': { effect: 'read', validate: none },
  'environment:probe': { effect: 'read', validate: optionalId },
  'config:get': { effect: 'read', validate: none },
  'config:save': { effect: 'write-config', validate: ([config]) => [requirePlainObject(config, 'config')] },
  'credentials:check': { effect: 'read', validate: args => requiredId(args, 'accountId') },
  'credentials:store': {
    effect: 'credential-store',
    validate: ([request]) => {
      requirePlainObject(request, 'request');
      if (!isBoundedString(request.password, PASSWORD_MAX_LENGTH)) throw new IpcError('IPC_INVALID_ARGS', `password must be a non-empty string (<= ${PASSWORD_MAX_LENGTH} chars)`);
      return [{ accountId: requireId(request.accountId, 'accountId'), password: request.password }];
    }
  },
  'credentials:delete': { effect: 'credential-store', validate: args => requiredId(args, 'accountId') },
  'credentials:reveal': { effect: 'read', validate: args => requiredId(args, 'accountId') },
  'app:paths': { effect: 'read', validate: none },
  'app:launch-mode': { effect: 'read', validate: none },
  'app:hide-window': { effect: 'window', validate: none },
  'diagnostics:preview': { effect: 'read', validate: optionalId },
  'diagnostics:export': { effect: 'dialog', validate: optionalId },
  'task:start-foundation': {
    effect: 'process-control',
    validate: ([selection]) => {
      if (isBoundedString(selection, ID_MAX_LENGTH)) return [selection];
      const object = requirePlainObject(selection, 'selection');
      for (const key of ['clientId', 'dataCenter']) {
        if (object[key] !== undefined && !(typeof object[key] === 'string' && object[key].length <= ID_MAX_LENGTH)) throw new IpcError('IPC_INVALID_ARGS', `selection.${key} must be a string (<= ${ID_MAX_LENGTH} chars)`);
      }
      return [object];
    }
  },
  'task:start-account': { effect: 'process-control', validate: args => requiredId(args, 'accountId') },
  'task:stop': { effect: 'process-control', validate: none },
  'datacenters:discover': { effect: 'process-control', validate: optionalId },
  'client:inspect': {
    effect: 'read',
    validate: ([directory]) => {
      // 只接受绝对路径：渲染层的路径全部来自目录选择对话框或已保存配置，相对路径会相对主进程 cwd 解析，属于意外来源。
      if (!isBoundedString(directory, PATH_MAX_LENGTH) || !isAbsolutePath(directory)) throw new IpcError('IPC_INVALID_ARGS', 'directory must be an absolute path');
      return [directory];
    }
  },
  'eas-settings:get': { effect: 'read', validate: args => requiredId(args, 'clientId') },
  'eas-settings:save': {
    effect: 'write-client-config',
    validate: ([request]) => {
      requirePlainObject(request, 'request');
      // dryRun=true 只做差异预览，不落盘；其余未知字段一律不透传。
      return [{ clientId: requireId(request.clientId, 'clientId'), values: requirePlainObject(request.values, 'values'), ...(request.dryRun === true ? { dryRun: true } : {}) }];
    }
  },
  'client:open-settings': { effect: 'launch-external', validate: args => requiredId(args, 'clientId') },
  'launcher:pick': { effect: 'dialog', validate: none },
  'client-directory:pick': { effect: 'dialog', validate: none }
});

function isAbsolutePath(value) {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value);
}

function validateCall(channel, args) {
  const spec = CHANNELS[channel];
  if (!spec) throw new IpcError('IPC_UNKNOWN_CHANNEL', `no contract for channel "${channel}"`);
  if (!Array.isArray(args)) throw new IpcError('IPC_INVALID_ARGS', 'args must be an array');
  return spec.validate(args);
}

module.exports = { CHANNELS, IPC_ERROR_CODES, IpcError, validateCall, isPlainObject, isBoundedString };
