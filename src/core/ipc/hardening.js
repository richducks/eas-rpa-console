// 渲染页加固（S2-01）：拒绝所有新窗口、阻止离开入口页的导航/重定向、禁止 <webview>。
// 入参是 BrowserWindow.webContents，不直接依赖 electron。

function hardenWebContents(webContents, { expectedUrl }) {
  const isExpectedUrl = url => typeof url === 'string' && url.split('#')[0] === expectedUrl;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event, url) => { if (!isExpectedUrl(url)) event.preventDefault(); });
  webContents.on('will-redirect', (event, url) => { if (!isExpectedUrl(url)) event.preventDefault(); });
  webContents.on('will-attach-webview', event => event.preventDefault());
}

module.exports = { hardenWebContents };
