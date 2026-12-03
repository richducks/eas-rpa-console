// S2-11 拆分：配置读写与凭据预检查（persistConfig/checkCredentials/populateSettings/loadConfig）。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, accounts:writable, addLog, appConfig:writable, clients:writable, credentialStates:writable, desktop, renderAccounts, renderCenters, renderClientSwitcher, selectedClientId:writable, syncSelectedClientData, toast, updateReadiness */
/* exported loadConfig, persistConfig */
async function persistConfig() {
  appConfig.clients = clients;
  appConfig.active_client_id = selectedClientId;
  appConfig.accounts = accounts;
  delete appConfig.launcher;
  if (appConfig.ui) delete appConfig.ui.data_centers;
  return desktop.saveConfig(appConfig);
}

async function checkCredentials() {
  credentialStates = {};
  await Promise.all(accounts.map(async account => {
    try { credentialStates[account.id] = Boolean((await desktop.checkCredential(account.id)).available); }
    catch { credentialStates[account.id] = false; }
  }));
  renderAccounts(); updateReadiness();
}

function populateSettings() {
  $('#startup-timeout').value = appConfig.global.startup_timeout_seconds;
  $('#login-timeout').value = appConfig.global.login_timeout_seconds;
  $('#retry-count').value = appConfig.global.retry_count;
  $('#poll-interval').value = appConfig.global.poll_interval_seconds;
  $('#continue-on-error').checked = appConfig.global.continue_on_error;
  renderClientSwitcher();
}

async function loadConfig() {
  const result = await desktop.getConfig();
  appConfig = result.config;
  clients = Array.isArray(appConfig.clients) ? appConfig.clients : [];
  accounts = Array.isArray(appConfig.accounts) ? appConfig.accounts : [];
  selectedClientId = clients.some(client => client.id === appConfig.active_client_id) ? appConfig.active_client_id : clients[0]?.id || null;
  syncSelectedClientData();
  populateSettings(); renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness();
  if (result.recovery?.recovered) toast('检测到配置损坏，已自动恢复最近一次有效设置');
  else if (result.recovery?.migrated) toast('旧版单客户端配置已升级为多客户端结构');
  else if (result.recovery?.migrationError) addLog('WARN', `旧配置迁移未能写盘：${result.recovery.migrationError}`);
  await checkCredentials();
}
