// S2-09：截图/布局回归探针，自 main.js 原样拆出。仅在 EAS_RPA_SCREENSHOT 设置时挂接，不影响正常运行路径。
const fs = require('fs');
const { app } = require('electron');

function attachScreenshotHarness(win) {
  // 被其他窗口遮挡时 Chromium 会节流渲染，capturePage 会拿到旧帧；截图场景强制显示并禁用节流。
  win.webContents.setBackgroundThrottling(false);
  win.show();
  win.webContents.once('did-finish-load', async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ready = await win.webContents.executeJavaScript('Boolean(window.__easRpaReady)').catch(() => false);
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const screenshotPage = process.env.EAS_RPA_SCREENSHOT_PAGE;
    if (['environment', 'logs', 'settings'].includes(screenshotPage)) await win.webContents.executeJavaScript(`goTo('${screenshotPage}')`);
    if (screenshotPage === 'environment') await win.webContents.executeJavaScript('probeEnvironment()');
    const screenshotModal = process.env.EAS_RPA_SCREENSHOT_MODAL;
    if (screenshotModal === 'clients') await win.webContents.executeJavaScript('openClientManager()');
    if (screenshotModal === 'client-editor') await win.webContents.executeJavaScript('openClientEditor()');
    // openAccountModal 有"先选客户端/读取数据中心"的 guard，截图 harness 只验证弹窗视觉，直接展示静态 DOM。
    if (screenshotModal === 'account') {
      // 同时验证明文切换态（眼睛图标切换 + input type=text）与编辑模式下的"查看已保存密码"按钮。
      const modalState = await win.webContents.executeJavaScript("(() => { const modal = document.querySelector('#account-modal'); modal.classList.add('open'); modal.setAttribute('aria-hidden', 'false'); const form = document.querySelector('#account-form'); form.elements.password.value = 'dummy-pass-value'; setPasswordVisibility(form.elements.password, true); document.querySelector('#reveal-saved-password').hidden = false; return { className: modal.className, display: getComputedStyle(modal).display, inputType: form.elements.password.type, toggleClass: document.querySelector('[data-password-toggle]').className, revealHidden: document.querySelector('#reveal-saved-password').hidden }; })()");
      console.log('[screenshot-harness] account modal state:', JSON.stringify(modalState));
    }
    if (process.env.EAS_RPA_SCREENSHOT_THEME === 'dark') await win.webContents.executeJavaScript("document.body.classList.add('dark')");
    await new Promise(resolve => setTimeout(resolve, 250));
    if (process.env.EAS_RPA_LAYOUT_REPORT) {
      const layout = await win.webContents.executeJavaScript(`({
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        bodyScrollWidth: document.body.scrollWidth,
        background: getComputedStyle(document.querySelector('.app-shell')).backgroundColor
      })`);
      fs.writeFileSync(process.env.EAS_RPA_LAYOUT_REPORT, JSON.stringify(layout, null, 2));
    }
    // capturePage 在本机 --disable-gpu + 软件渲染下会返回早期合成帧（DOM 与画面脱节），
    // 改走 CDP Page.captureScreenshot 且 fromSurface:false，强制 renderer 即时绘制。
    let image;
    try {
      win.webContents.debugger.attach('1.3');
      const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: false });
      image = { toPNG: () => Buffer.from(shot.data, 'base64') };
    } catch (debuggerError) {
      console.log('[screenshot-harness] CDP capture failed, fallback to capturePage:', debuggerError.message || debuggerError);
      image = await win.webContents.capturePage();
    }
    if (screenshotModal === 'account') {
      const afterCapture = await win.webContents.executeJavaScript("(() => { const modal = document.querySelector('#account-modal'); return { className: modal.className, display: getComputedStyle(modal).display, ready: Boolean(window.__easRpaReady) }; })()");
      console.log('[screenshot-harness] after capture:', JSON.stringify(afterCapture));
    }
    fs.writeFileSync(process.env.EAS_RPA_SCREENSHOT, image.toPNG());
    app.quit();
  });
}

module.exports = { attachScreenshotHarness };
