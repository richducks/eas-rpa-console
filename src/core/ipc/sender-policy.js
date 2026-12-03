// IPC 调用来源策略（S2-01）：只有本应用创建并登记的窗口、且请求来自其主框架与渲染入口页本身，才视为可信。
// 不依赖 electron：入参是 Electron 传给 ipcMain.handle 的 event 对象（sender / senderFrame），便于纯 Node 测试。

const TRUSTED_URL_FRAGMENT = '#';

function createSenderPolicy({ expectedUrl }) {
  const trusted = new Set();
  const isExpectedUrl = url => typeof url === 'string' && url.split(TRUSTED_URL_FRAGMENT)[0] === expectedUrl;

  return {
    get trustedCount() { return trusted.size; },
    trust(webContents) {
      trusted.add(webContents);
      webContents.once?.('destroyed', () => trusted.delete(webContents));
    },
    authorize(event) {
      const sender = event?.sender;
      if (!sender || sender.isDestroyed?.() || !trusted.has(sender)) return { code: 'IPC_UNTRUSTED_SENDER', reason: 'sender-not-registered' };
      const frame = event.senderFrame;
      const mainFrame = sender.mainFrame;
      const isMainFrame = frame && mainFrame && (frame === mainFrame
        || (typeof frame.frameTreeNodeId === 'number' && frame.frameTreeNodeId === mainFrame.frameTreeNodeId));
      if (!isMainFrame) return { code: 'IPC_UNTRUSTED_SENDER', reason: 'not-main-frame' };
      if (!isExpectedUrl(frame.url)) return { code: 'IPC_UNTRUSTED_SENDER', reason: 'unexpected-frame-url' };
      return null;
    }
  };
}

module.exports = { createSenderPolicy };
