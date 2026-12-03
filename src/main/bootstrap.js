// S2-09：启动编排。app ready 后按固定顺序：迁移旧用户数据 → 组装依赖 → 桌面集成 → 注册 IPC；窗口由调用方在之后创建，
// 保证渲染页首个 IPC 到达时处理器已就绪。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, ipcMain } = require('electron');
const { migrateLegacyUserData } = require('../core/user-data-migration');
const { syncDesktopIntegration } = require('../core/desktop-integration');
const { registerIpc } = require('../core/ipc/register');
const { createAppContext } = require('./context');
const { registerIpcHandlers } = require('./ipc-handlers');

function startApplication({ currentPlatform, paths, launchMode }) {
  const dataDirectory = app.getPath('userData');
  const migration = migrateLegacyUserData({
    currentDirectory: dataDirectory,
    legacyDirectories: [
      path.join(app.getPath('appData'), 'eascloud-rpa-console'),
      path.join(app.getPath('appData'), 'EAS自动登录中心'),
      path.join(app.getPath('appData'), 'EAS 自动登录中心')
    ]
  });
  const context = createAppContext({ dataDirectory, javaAssetRoot: paths.javaAssets, rendererUrl: paths.rendererUrl, launchMode, currentPlatform });
  context.configStore.ensure();
  if (migration.migrated) context.logger.write('INFO', 'LEGACY_USER_DATA_MIGRATED', { migrated_files: migration.files });
  if (currentPlatform.isLinux && app.isPackaged) {
    try {
      const home = os.homedir();
      const executable = fs.existsSync('/usr/bin/eas-cloud-login') ? '/usr/bin/eas-cloud-login' : (process.env.APPIMAGE || process.execPath);
      syncDesktopIntegration({
        homeDirectory: home,
        executable,
        clientIcon: path.join(home, '.local', 'share', 'icons', 'hicolor', '32x32', 'apps', 'kingdee-eas-client.png'),
        settingIcon: path.join(home, 'kingdee', 'eas', 'client', 'bin', 'set-url.ico'),
        fallbackIcon: paths.icon
      });
    } catch (error) {
      context.logger.write('WARN', 'DESKTOP_INTEGRATION_FAILED', { error_code: error.code || 'DESKTOP_INTEGRATION_FAILED', message: error.message });
    }
  }
  const handle = registerIpc({
    ipcMain,
    policy: context.senderPolicy,
    onRejected: ({ channel, code, reason }) => context.logger.write('WARN', 'IPC_REJECTED', { run_id: null, account_id: null, stage: 'IPC', status: 'REJECTED', channel, error_code: code, reason })
  });
  registerIpcHandlers({ handle, context });
  return context;
}

module.exports = { startApplication };
