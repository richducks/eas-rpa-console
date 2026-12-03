// S2-09：主窗口。只信任本窗口的 webContents（主框架 + 入口页 URL）；阻止新窗口与外部导航。
const { app, BrowserWindow, screen } = require('electron');
const { hardenWebContents } = require('../core/ipc/hardening');
const { MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT, loadWindowState, saveWindowState, windowStatePath } = require('./window-state');
const { attachScreenshotHarness } = require('./screenshot-harness');

function createMainWindow({ senderPolicy, rendererUrl, rendererPath, preloadPath, iconPath }) {
  const state = loadWindowState({ file: windowStatePath(app.getPath('userData')), displays: screen.getAllDisplays() });
  const screenshotWidth = Number.parseInt(process.env.EAS_RPA_SCREENSHOT_WIDTH || '', 10);
  const screenshotHeight = Number.parseInt(process.env.EAS_RPA_SCREENSHOT_HEIGHT || '', 10);
  const forcedScreenshotSize = Boolean(process.env.EAS_RPA_SCREENSHOT && Number.isFinite(screenshotWidth) && Number.isFinite(screenshotHeight));
  const win = new BrowserWindow({
    width: forcedScreenshotSize ? Math.max(MIN_WINDOW_WIDTH, screenshotWidth) : state?.width || 1180,
    height: forcedScreenshotSize ? Math.max(MIN_WINDOW_HEIGHT, screenshotHeight) : state?.height || 760,
    ...(!forcedScreenshotSize && state ? { x: state.x, y: state.y } : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    resizable: true,
    title: 'EAS RPA 工作台',
    icon: iconPath,
    backgroundColor: '#eef1f5',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  senderPolicy.trust(win.webContents);
  hardenWebContents(win.webContents, { expectedUrl: rendererUrl });

  win.on('close', () => saveWindowState({
    file: windowStatePath(app.getPath('userData')),
    snapshot: () => ({ ...win.getNormalBounds(), maximized: win.isMaximized() })
  }));
  if (!forcedScreenshotSize && state?.maximized) win.maximize();

  win.loadFile(rendererPath);

  if (process.env.EAS_RPA_SCREENSHOT) attachScreenshotHarness(win);
  return win;
}

module.exports = { createMainWindow };
