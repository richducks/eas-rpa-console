// S2-11 拆分：账号弹窗（新增/编辑/删除）与账号表单提交（含凭据存取）。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, accounts:writable, credentialStates, dataCenters, deleteArmed:writable, desktop, escapeHtml, persistConfig, renderAccounts, renderCenters, renderClientManager, selectedClient, selectedClientId, selectedDataCenter:writable, toast, updateReadiness */
/* exported deleteCurrentAccount, openAccountModal */
function openAccountModal(accountId = null) {
  if (!selectedClient()) return toast('请先选择客户端');
  if (!dataCenters.length) return toast('请先读取数据中心');
  const form = $('#account-form');
  form.reset();
  $('#account-data-center').innerHTML = dataCenters.map(center => `<option value="${escapeHtml(center)}">${escapeHtml(center)}</option>`).join('');
  const account = accountId ? accounts.find(item => item.id === accountId && item.client_id === selectedClientId) : null;
  form.elements.accountId.value = account?.id || '';
  form.elements.dataCenter.value = account?.data_center || selectedDataCenter || dataCenters[0];
  form.elements.username.value = account?.username || '';
  form.elements.password.required = !account;
  $('#account-modal-title').textContent = account ? '编辑账号' : '添加账号';
  const deleteButton = $('#delete-account');
  deleteButton.hidden = !account;
  deleteButton.textContent = '删除账号'; deleteButton.classList.remove('armed'); deleteArmed = false;
  $('#account-modal').classList.add('open'); $('#account-modal').setAttribute('aria-hidden', 'false'); form.elements.username.focus();
}

function closeAccountModal() {
  $('#account-modal').classList.remove('open'); $('#account-modal').setAttribute('aria-hidden', 'true');
  $('#account-form').querySelectorAll('input[type="password"]').forEach(input => { input.value = ''; });
}

async function deleteCurrentAccount() {
  const accountId = String($('#account-form').elements.accountId.value || '');
  const account = accounts.find(item => item.id === accountId);
  if (!account) return;
  if (!deleteArmed) { deleteArmed = true; $('#delete-account').textContent = '再次点击删除'; $('#delete-account').classList.add('armed'); return toast('再次点击“删除”确认此操作'); }
  const index = accounts.indexOf(account); accounts.splice(index, 1);
  const saved = await persistConfig();
  if (!saved.valid) { accounts.splice(index, 0, account); return toast(saved.errors[0]); }
  const credential = await desktop.deleteCredential(account.id); delete credentialStates[account.id];
  closeAccountModal(); renderClientManager(); renderCenters(); renderAccounts(); updateReadiness();
  toast(credential.deleted || credential.code === 'CREDENTIAL_MISSING' ? '账号已删除' : '账号已删除；旧密码凭据未能清理');
}

$('#account-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget; const data = new FormData(form);
  const username = String(data.get('username') || '').trim(); const dataCenter = String(data.get('dataCenter') || '').trim(); const password = String(data.get('password') || ''); const existingId = String(data.get('accountId') || '');
  if (!selectedClientId) return toast('请先选择客户端');
  if (!username || !dataCenter) return toast('请填写数据中心和用户名');
  let account = accounts.find(item => item.id === existingId); const snapshot = account ? { ...account } : null; const isNew = !account;
  if (isNew) {
    const safe = username.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'') || 'account'; const id = `${safe}-${Date.now().toString(36)}`;
    account = { id, client_id: selectedClientId, name: username, data_center: dataCenter, username, password_keyring_service: 'eascloud-rpa', password_keyring_key: id, enabled: true }; accounts.push(account);
  } else {
    account.name = username; account.username = username; account.data_center = dataCenter; account.client_id = selectedClientId;
  }
  const saved = await persistConfig();
  if (!saved.valid) { if (isNew) accounts = accounts.filter(item => item !== account); else Object.assign(account, snapshot); return toast(saved.errors[0]); }
  if (password) {
    const stored = await desktop.storeCredential(account.id, password);
    if (!stored.stored) { if (isNew) accounts = accounts.filter(item => item.id !== account.id); else Object.assign(account, snapshot); await persistConfig(); return toast('密码未能写入系统安全存储，本次修改已回滚'); }
    credentialStates[account.id] = true;
  }
  selectedDataCenter = dataCenter; closeAccountModal(); renderClientManager(); renderCenters(); renderAccounts(); updateReadiness(); toast(isNew ? '账号已添加，可以登录' : '账号已更新');
};
