// S2-09：截图/布局回归探针，自 main.js 原样拆出。仅在 EAS_RPA_SCREENSHOT 设置时挂接，不影响正常运行路径。
const fs = require('fs');
const { app } = require('electron');

function attachScreenshotHarness(win) {
  win.webContents.once('did-finish-load', async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ready = await win.webContents.executeJavaScript('Boolean(window.__easRpaReady)').catch(() => false);
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const screenshotPage = process.env.EAS_RPA_SCREENSHOT_PAGE;
    if (['environment', 'logs', 'settings'].includes(screenshotPage)) await win.webContents.executeJavaScript(`goTo('${screenshotPage}')`);
    if (['workbench', 'home', 'apps', 'tasks'].includes(screenshotPage)) {
      await win.webContents.executeJavaScript(`(() => {
        showWorkbenchDemo();
        const auth = document.getElementById('auth-view');
        const workbench = document.getElementById('workbench-view');
        if (auth) { auth.hidden = true; auth.style.display = 'none'; }
        if (workbench) { workbench.hidden = false; workbench.style.display = 'grid'; }
        return { authHidden: auth?.hidden, workbenchHidden: workbench?.hidden };
      })()`);
      if (screenshotPage !== 'workbench') await win.webContents.executeJavaScript(`showWorkspacePage('${screenshotPage}')`);
    }
    if (screenshotPage === 'environment') await win.webContents.executeJavaScript('probeEnvironment()');
    const screenshotModal = process.env.EAS_RPA_SCREENSHOT_MODAL;
    if (screenshotModal === 'clients') await win.webContents.executeJavaScript('openClientManager()');
    if (screenshotModal === 'client-editor') await win.webContents.executeJavaScript('openClientEditor()');
    if (process.env.EAS_RPA_SCREENSHOT_THEME === 'dark') await win.webContents.executeJavaScript("document.body.classList.add('dark')");
    await new Promise(resolve => setTimeout(resolve, 250));
    if (process.env.EAS_RPA_LAYOUT_REPORT) {
      const layout = await win.webContents.executeJavaScript(`({
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        bodyScrollWidth: document.body.scrollWidth,
        authVisible: !document.getElementById('auth-view')?.hidden,
        workbenchVisible: !document.getElementById('workbench-view')?.hidden,
        workbenchColumns: document.querySelector('.workbench-view') ? getComputedStyle(document.querySelector('.workbench-view')).gridTemplateColumns : null,
        background: getComputedStyle(document.querySelector('.rpa-root')).backgroundColor
      })`);
      fs.writeFileSync(process.env.EAS_RPA_LAYOUT_REPORT, JSON.stringify(layout, null, 2));
    }
    const image = await win.webContents.capturePage();
    fs.writeFileSync(process.env.EAS_RPA_SCREENSHOT, image.toPNG());
    app.quit();
  });
}

module.exports = { attachScreenshotHarness };
