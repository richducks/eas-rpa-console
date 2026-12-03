// S2-11 拆分：抽屉开合与页面导航（closeDrawers/openDrawer/openClientSettings/goTo）。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, $$, loadEasSettings, openClientManager, probeEnvironment, renderClientSwitcher, selectedClient, showWorkspacePage */
/* exported openClientSettings */
function closeDrawers() {
  $$('.side-drawer').forEach(drawer => { drawer.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true'); });
}

async function openDrawer(id) {
  closeDrawers();
  const drawer = $(`#${id}`);
  if (!drawer) return;
  drawer.classList.add('open'); drawer.setAttribute('aria-hidden', 'false');
  if (id === 'diagnostic-drawer') await probeEnvironment();
  if (id === 'settings-drawer') { renderClientSwitcher(); await loadEasSettings(); }
}

async function openClientSettings() {
  if (!selectedClient()) return openClientManager();
  await openDrawer('settings-drawer');
}

// 主进程在截图模式下通过 executeJavaScript("goTo(...)") 调用，静态分析看不到引用。
// eslint-disable-next-line no-unused-vars
function goTo(page) {
  if (page === 'environment' || page === 'logs') return openDrawer('diagnostic-drawer');
  if (page === 'settings') return openDrawer('settings-drawer');
  if (['home','apps','tasks'].includes(page)) return showWorkspacePage(page);
  closeDrawers();
}
