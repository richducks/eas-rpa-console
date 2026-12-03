// IPC 统一注册器（S2-01）：每个 handler 先过来源策略，再过参数契约，通过后才调用业务处理器。
// 被拒绝的调用只上报通道名与原因码，不上报参数（参数可能含密码）。

const { CHANNELS, validateCall } = require('./contract');

function registerIpc({ ipcMain, policy, onRejected = () => {} }) {
  return function handle(channel, handler) {
    if (!CHANNELS[channel]) throw new Error(`IPC_UNKNOWN_CHANNEL: ${channel}`);
    if (typeof handler !== 'function') throw new Error(`handler for "${channel}" must be a function`);
    ipcMain.handle(channel, async (event, ...args) => {
      const denial = policy.authorize(event);
      if (denial) {
        onRejected({ channel, code: denial.code, reason: denial.reason });
        throw Object.assign(new Error(`${denial.code}: ${channel}`), { code: denial.code });
      }
      let validated;
      try {
        validated = validateCall(channel, args);
      } catch (error) {
        onRejected({ channel, code: error.code || 'IPC_INVALID_ARGS', reason: error.message });
        throw error;
      }
      return handler(event, ...validated);
    });
  };
}

module.exports = { registerIpc };
