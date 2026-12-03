// 组合根（S2-09）：只负责 userData 路径、启动参数解析、路径表与模块编排；窗口/启动/IPC/依赖组装/生命周期分别在 src/main/ 下。
const { app } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { currentPlatform } = require('./platform');
const { startApplication } = require('./main/bootstrap');
const { registerLifecycle } = require('./main/lifecycle');
const { createMainWindow } = require('./main/window');

// 必须在 app ready 之前设置，否则迁移/配置/日志会落到默认目录。
if (process.env.EAS_RPA_USER_DATA_DIR) app.setPath('userData', path.resolve(process.env.EAS_RPA_USER_DATA_DIR));
else app.setPath('userData', path.join(app.getPath('appData'), 'enterprise-login-hub'));

const launchMode = process.argv.find(arg => arg.startsWith('--mode='))?.split('=')[1] || 'login';
const rendererPath = path.join(__dirname, 'renderer', 'index.html');
const paths = Object.freeze({
  preload: path.join(__dirname, 'preload.js'),
  renderer: rendererPath,
  rendererUrl: pathToFileURL(rendererPath).href,
  icon: path.join(__dirname, '..', 'build', 'icons', '512x512.png'),
  javaAssets: app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'java') : path.join(__dirname, '..', 'build', 'java')
});

let context = null;
const openMainWindow = () => createMainWindow({
  senderPolicy: context.senderPolicy,
  rendererUrl: paths.rendererUrl,
  rendererPath: paths.renderer,
  preloadPath: paths.preload,
  iconPath: paths.icon
});

registerLifecycle({ currentPlatform, getContext: () => context, openWindow: openMainWindow });

// 处理器注册先于窗口创建：渲染页加载即发起 IPC，顺序不可颠倒。
app.whenReady().then(() => {
  context = startApplication({ currentPlatform, paths, launchMode });
  openMainWindow();
});
