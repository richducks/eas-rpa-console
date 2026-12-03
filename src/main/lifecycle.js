// S2-09：应用生命周期。退出前记录未确认退出的进程（S2-05）、全窗口关闭时的退出策略、macOS 重新激活时重建窗口。
const { app, BrowserWindow } = require('electron');

function registerLifecycle({ currentPlatform, getContext, openWindow }) {
  // 退出时仍有已发停止信号但未确认退出的进程，只记录不强行阻塞退出。
  app.on('before-quit', () => {
    const { runner, logger } = getContext() || {};
    const pending = runner?.processManager?.pending?.() || [];
    if (pending.length) logger?.write('WARN', 'PROCESSES_UNRESOLVED', { run_id: null, account_id: null, stage: 'STOP', status: 'PENDING', count: pending.length, pids: pending.map(item => item.pid) });
  });

  app.on('window-all-closed', () => {
    if (currentPlatform.shouldQuitOnAllWindowsClosed) app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
}

module.exports = { registerLifecycle };
