// S2-11 拆分：登录执行（单账号/直登/批量）、停止与任务事件处理。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, accounts:writable, activeAccountId:writable, addLog, checkCredentials, credentialStates, desktop, enabledCurrentAccounts, enterWorkbench, hasClient, openAccountModal, persistConfig, probeEnvironment, renderAccounts, renderLoginShell, renderRunTimeline, runTimeline, running:writable, selectedClient, selectedClientId, selectedDataCenter:writable, stageLabels, toast, updateReadiness */
/* exported directLogin, handleTaskEvent, runBatch */
/* exported activeAccountId */
async function runSingle(accountId) {
  if (running) return stopRun();
  const account = accounts.find(item => item.id === accountId && item.client_id === selectedClientId); if (!account) return null;
  try { credentialStates[accountId] = Boolean((await desktop.checkCredential(accountId)).available); } catch { credentialStates[accountId] = false; }
  if (!credentialStates[accountId]) { renderAccounts(); toast('请输入密码后再登录'); return null; }
  runTimeline.clear(); renderRunTimeline();
  running = true; activeAccountId = accountId; updateReadiness(); renderAccounts(); addLog('INFO', `开始登录 ${selectedClient()?.remark || ''} / ${account.data_center} / ${account.username}`);
  let result = null;
  try { result = await desktop.startAccountRun(accountId); toast(result.status === 'SUCCESS' ? '登录成功' : result.message || '登录失败'); }
  catch (error) { addLog('WARN', `登录调用失败：${error.message}`); toast('登录失败，请查看检测信息'); }
  finally { running = false; activeAccountId = null; updateReadiness(); renderAccounts(); }
  return result;
}

async function prepareDirectAccount() {
  const username = String($('#shell-username').value || '').trim();
  const password = String($('#shell-password').value || '');
  const dataCenter = String($('#shell-data-center').value || selectedDataCenter || '').trim();
  if (!selectedClientId) throw new Error('请先配置 EAS 客户端');
  if (!dataCenter) throw new Error('请选择数据中心');
  if (!username) throw new Error('请输入用户名');
  selectedDataCenter = dataCenter;
  let account = accounts.find(item => item.client_id === selectedClientId && item.data_center === dataCenter && item.username === username);
  const existing = Boolean(account);
  const snapshot = account ? { ...account } : null;
  if (!account) {
    const safe = username.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'') || 'account';
    const id = `${safe}-${Date.now().toString(36)}`;
    account = { id, client_id: selectedClientId, name: username, data_center: dataCenter, username, password_keyring_service: 'eascloud-rpa', password_keyring_key: id, enabled: true };
    accounts.push(account);
  } else {
    account.name = username; account.enabled = true; account.data_center = dataCenter; account.client_id = selectedClientId;
  }
  const saved = await persistConfig();
  if (!saved.valid) {
    if (existing) Object.assign(account, snapshot); else accounts = accounts.filter(item => item !== account);
    throw new Error(saved.errors[0] || '账号保存失败');
  }
  if (password) {
    const stored = await desktop.storeCredential(account.id, password);
    if (!stored.stored) {
      if (existing) Object.assign(account, snapshot); else accounts = accounts.filter(item => item.id !== account.id);
      await persistConfig();
      throw new Error('密码未能写入系统安全存储');
    }
    credentialStates[account.id] = true;
  } else {
    credentialStates[account.id] = Boolean((await desktop.checkCredential(account.id)).available);
    if (!credentialStates[account.id]) {
      if (!existing) { accounts = accounts.filter(item => item.id !== account.id); await persistConfig(); }
      throw new Error('该账号没有已保存密码，请输入密码');
    }
  }
  renderAccounts(); updateReadiness();
  return account;
}

async function directLogin(event) {
  event?.preventDefault();
  if (running) return stopRun();
  const button = $('#shell-login');
  try {
    if (!hasClient()) { await probeEnvironment(); if (!hasClient()) throw new Error('EAS 客户端未准备好，请打开配置检查路径'); }
    const account = await prepareDirectAccount();
    button.disabled = true; button.textContent = '正在登录…';
    const result = await runSingle(account.id);
    if (result?.status === 'SUCCESS') {
      $('#shell-password').value = '';
      enterWorkbench(account);
    }
  } catch (error) {
    toast(error.message || '登录失败');
    addLog('WARN', `登录准备失败：${error.message}`);
  } finally {
    if (!running) renderLoginShell();
  }
}

async function runBatch() {
  if (running) return stopRun();
  if (!selectedClientId) return toast('请选择 EAS 客户端');
  if (!selectedDataCenter) return toast('请选择数据中心');
  const enabled = enabledCurrentAccounts(); if (!enabled.length) return toast('请至少启用一个账号');
  await checkCredentials(); const missing = enabled.find(account => credentialStates[account.id] !== true);
  if (missing) { toast(`${missing.username} 还没有可用密码`); return openAccountModal(missing.id); }
  runTimeline.clear(); renderRunTimeline();
  running = true; updateReadiness(); $('#run-button').textContent = '停止登录'; addLog('INFO', `开始批量登录 ${selectedClient()?.remark || ''} / ${selectedDataCenter}，共 ${enabled.length} 个账号`);
  try { const result = await desktop.startFoundationRun({ clientId: selectedClientId, dataCenter: selectedDataCenter }); toast(result.status === 'SUCCESS' ? `登录完成：${result.succeeded}/${result.total}` : result.message || '批量登录结束'); }
  catch (error) { addLog('WARN', `批量登录调用失败：${error.message}`); toast('批量登录失败，请查看诊断'); }
  finally { running = false; $('#run-button').textContent = '登录已启用账号'; updateReadiness(); renderAccounts(); }
}

async function stopRun() {
  const result = await desktop.stopRun(); toast(result.stopped ? '已停止本次登录相关进程' : '当前没有可停止的登录任务');
}

function handleTaskEvent(event) {
  runTimeline.record(event);
  renderRunTimeline();
  const label = stageLabels[event.stage] || event.stage; const level = event.status === 'FAILED' ? 'WARN' : event.status === 'SUCCESS' ? 'SUCCESS' : 'INFO';
  const attempt = event.attempt && event.maxAttempts ? ` [${event.attempt}/${event.maxAttempts}]` : '';
  addLog(level, `${label}${attempt}${event.message ? `：${event.message}` : ''}${event.errorCode ? ` (${event.errorCode})` : ''}`);
}
