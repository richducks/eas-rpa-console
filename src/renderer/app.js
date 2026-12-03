// S2-11 拆分：仅保留事件绑定与启动编排（boot）；状态/视图/各业务模块见同目录其他脚本。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, $$, activateClient, addLog, addManualDatacenter, appConfig, clientStorageKey, clients, closeAccountModal, closeClientEditor, closeClientManager, closeDatacenterModal, closeDrawers, deleteCurrentAccount, deleteCurrentClient, desktop, directLogin, exportDiagnostics, handleTaskEvent, inspectClientFormDirectory, loadConfig, logs:writable, openAccountModal, openClientEditor, openClientManager, openClientSettings, openDatacenterModal, openDrawer, persistConfig, probeEnvironment, refreshDataCenters, renderAccounts, renderLoginShell, renderLogs, renderRunTimeline, renderWorkspaceModules, runBatch, saveEasSettings, selectedDataCenter:writable, showWorkspacePage, toast, updateReadiness */
/* exported logs */
$('#run-button').onclick = runBatch;
$('#open-client-settings').onclick = openClientSettings;
$('#refresh-datacenters').onclick = refreshDataCenters;
$('#manual-datacenter').onclick = openDatacenterModal;
$('#choose-client-directory').onclick = openClientManager;
$('#setup-client').onclick = () => clients.length ? openClientManager() : openClientEditor();
$('#setup-centers').onclick = refreshDataCenters;
$('#setup-account').onclick = () => openAccountModal();
$('#add-account').onclick = () => openAccountModal();
$('#manage-clients').onclick = openClientManager;
$('#settings-manage-clients').onclick = openClientManager;
$('#client-select').onchange = event => activateClient(event.currentTarget.value);
$('#add-client').onclick = () => openClientEditor();
$('#browse-client-editor').onclick = async () => { const directory = await desktop.pickClientDirectory(); if (directory) await inspectClientFormDirectory(directory); };
$('#browse-client-launcher').onclick = async () => { const file = await desktop.pickLauncher(); if (file) $('#client-form').elements.desktopFile.value = file; };
$('#client-form').elements.clientDirectory.onchange = event => { if (event.currentTarget.value.trim()) inspectClientFormDirectory(event.currentTarget.value.trim()); };
$('#delete-client').onclick = deleteCurrentClient;
$$('.client-modal-close').forEach(item => item.onclick = closeClientManager);
$$('.client-editor-close').forEach(item => item.onclick = closeClientEditor);
$('#client-modal').onclick = event => { if (event.target === $('#client-modal')) closeClientManager(); };
$('#client-editor-modal').onclick = event => { if (event.target === $('#client-editor-modal')) closeClientEditor(); };
$('#probe-button').onclick = probeEnvironment;
$('#export-diagnostics').onclick = exportDiagnostics;
$('#clear-logs').onclick = () => { logs = []; renderLogs(); };
$('#settings-button').onclick = () => openDrawer('settings-drawer');
$('#diagnostic-toggle').onclick = () => openDrawer('diagnostic-drawer');
$('#workspace-diagnostic').onclick = () => openDrawer('diagnostic-drawer');
$('#workspace-settings').onclick = () => openDrawer('settings-drawer');
$$('[data-workspace-page]').forEach(button => button.onclick = () => showWorkspacePage(button.dataset.workspacePage));
$('#shell-manage-client').onclick = openClientManager;
$('#shell-refresh').onclick = refreshDataCenters;
$('#direct-login-form').onsubmit = directLogin;
$('#shell-reset').onclick = () => { $('#shell-username').value = ''; $('#shell-password').value = ''; $('#shell-username').focus(); };
$('#shell-data-center').onchange = event => { selectedDataCenter = event.currentTarget.value || null; try { if (selectedDataCenter) localStorage.setItem(clientStorageKey(), selectedDataCenter); } catch {} renderAccounts(); updateReadiness(); };
$('#eas-settings-form').onsubmit = saveEasSettings;
$$('[data-close-drawer]').forEach(button => button.onclick = closeDrawers);
$$('#account-modal .modal-close').forEach(item => item.onclick = closeAccountModal);
$('#delete-account').onclick = deleteCurrentAccount;
$('#datacenter-form').onsubmit = addManualDatacenter;
$$('.datacenter-modal-close').forEach(item => item.onclick = closeDatacenterModal);
$('#datacenter-modal').onclick = event => { if (event.target === $('#datacenter-modal')) closeDatacenterModal(); };
$('#account-modal').onclick = event => { if (event.target === $('#account-modal')) closeAccountModal(); };
$('#save-settings').onclick = async () => {
  appConfig.global.startup_timeout_seconds = Number($('#startup-timeout').value);
  appConfig.global.login_timeout_seconds = Number($('#login-timeout').value);
  appConfig.global.retry_count = Number($('#retry-count').value);
  appConfig.global.poll_interval_seconds = Number($('#poll-interval').value);
  appConfig.global.continue_on_error = $('#continue-on-error').checked;
  const result = await persistConfig(); if (!result.valid) return toast(result.errors[0]);
  await probeEnvironment(); updateReadiness(); toast('设置已保存');
};

async function boot() {
  try {
    renderLogs(); renderRunTimeline(); await loadConfig(); desktop.onTaskEvent(handleTaskEvent);
    await probeEnvironment();
    const launchMode = await desktop.getLaunchMode().catch(() => 'login');
    if (launchMode === 'settings') await openDrawer('settings-drawer');
    renderLoginShell();
    renderWorkspaceModules();
  } catch (error) { console.error(error); addLog('WARN', `初始化失败：${error.message}`); toast(`初始化失败：${error.message}`); }
  finally { window.__easRpaReady = true; }
}

boot();
