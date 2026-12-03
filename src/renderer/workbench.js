// S2-11 拆分：登录后工作台（应用中心模块、页签切换、进入/演示工作台）。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, $$, authenticatedAccount:writable, clientVersionLabel, escapeHtml, renderRunTimeline, selectedClient, selectedDataCenter, workspaceModules, workspacePage:writable */
function renderWorkspaceModules() {
  const cards = workspaceModules.map(item => `<button type="button" class="quick-app" data-module="${escapeHtml(item.id)}"><span class="app-icon">${escapeHtml(item.icon)}</span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.state)}</small></button>`).join('');
  const home = $('#home-quick-apps');
  if (home) home.innerHTML = cards;
  const grid = $('#app-module-grid');
  if (grid) grid.innerHTML = workspaceModules.map(item => `<article class="module-card"><div class="module-card-head"><span class="app-icon">${escapeHtml(item.icon)}</span><span class="module-state">${escapeHtml(item.state)}</span></div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p></article>`).join('');
}

function showWorkspacePage(page = 'home') {
  workspacePage = ['home','apps','tasks'].includes(page) ? page : 'home';
  $$('.workspace-page').forEach(node => node.classList.toggle('active', node.id === `workspace-${workspacePage}-page`));
  $$('[data-workspace-page]').forEach(button => button.classList.toggle('active', button.dataset.workspacePage === workspacePage));
  const titles = { home: '首页', apps: '应用中心', tasks: '自动化任务' };
  if ($('#workspace-page-title')) $('#workspace-page-title').textContent = titles[workspacePage];
}

function enterWorkbench(account = authenticatedAccount) {
  authenticatedAccount = account || authenticatedAccount;
  const client = selectedClient();
  const username = authenticatedAccount?.username || $('#shell-username')?.value || '用户';
  const center = authenticatedAccount?.data_center || selectedDataCenter || '-';
  $('#auth-view').hidden = true;
  $('#workbench-view').hidden = false;
  $('#workspace-user').textContent = username;
  $('#workspace-avatar').textContent = String(username || 'U').slice(0,1).toUpperCase();
  $('#workspace-datacenter').textContent = center;
  $('#workspace-client').textContent = client?.remark || 'EAS 客户端';
  $('#home-client-version').textContent = clientVersionLabel(client);
  $('#home-client-name').textContent = client?.remark || '当前客户端';
  $('#home-center').textContent = center;
  $('#session-user').textContent = username;
  $('#session-center').textContent = center;
  $('#session-client').textContent = client?.remark || '-';
  renderWorkspaceModules();
  renderRunTimeline();
  showWorkspacePage('home');
}

function showWorkbenchDemo() {
  enterWorkbench({ username: 'demo', data_center: '演示数据中心' });
}
window.showWorkbenchDemo = showWorkbenchDemo;
window.showWorkspacePage = showWorkspacePage;
