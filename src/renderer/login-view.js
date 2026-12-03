// S2-11 拆分：登录页视图（客户端切换器、登录外壳、就绪检查、数据中心与账号列表渲染）。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, $$, accounts, activeAccountId, clientAccounts, clientStorageKey, clientVersionLabel, clients, credentialStates, currentAccounts, dataCenters:writable, enabledCurrentAccounts, escapeHtml, hasClient, launcherReady, openAccountModal, persistConfig, runSingle, running, selectedClient, selectedClientId, selectedDataCenter:writable, toast, uniqueStrings */
function renderClientSwitcher() {
  const client = selectedClient();
  const select = $('#client-select');
  select.innerHTML = clients.length
    ? clients.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === selectedClientId ? 'selected' : ''}>${escapeHtml(item.remark)}</option>`).join('')
    : '<option value="">尚未添加客户端</option>';
  select.disabled = running || !clients.length;
  $('#active-client-label').textContent = client?.remark || '尚未添加';
  $('#active-client-meta').textContent = client ? `${clientVersionLabel(client)} · ${dataCenters.length} 个数据中心` : '保存常用 EAS 客户端后可快速切换';
  $('#settings-client-count').textContent = `${clients.length} 个客户端`;
  $('#settings-active-client').textContent = client ? `当前：${client.remark} · ${clientVersionLabel(client)}` : '尚未选择';
  $('#manage-clients').disabled = running;
  $('#settings-manage-clients').disabled = running;
  renderLoginShell();
}

function renderLoginShell() {
  const client = selectedClient();
  const centerSelect = $('#shell-data-center');
  const previousCenter = centerSelect.value || selectedDataCenter || '';
  centerSelect.innerHTML = dataCenters.length
    ? dataCenters.map(center => `<option value="${escapeHtml(center)}">${escapeHtml(center)}</option>`).join('')
    : '<option value="">尚未读取数据中心</option>';
  if (dataCenters.includes(previousCenter)) centerSelect.value = previousCenter;
  else if (selectedDataCenter && dataCenters.includes(selectedDataCenter)) centerSelect.value = selectedDataCenter;
  selectedDataCenter = centerSelect.value || selectedDataCenter || null;

  const availableAccounts = accounts.filter(account => account.client_id === selectedClientId && (!selectedDataCenter || account.data_center === selectedDataCenter));
  $('#shell-account-list').innerHTML = availableAccounts.map(account => `<option value="${escapeHtml(account.username)}"></option>`).join('');
  const username = $('#shell-username');
  if (!username.value && availableAccounts.length) username.value = availableAccounts[0].username;
  $('#shell-client-state').textContent = !client ? '尚未配置 EAS 客户端' : `${client.remark} · ${clientVersionLabel(client)} · ${launcherReady ? '已就绪' : '正在检查'}`;
  $('#shell-version').textContent = client ? clientVersionLabel(client) : 'EAS Cloud';
  const dot = $('#login-health-dot');
  dot.classList.toggle('ready', Boolean(client && launcherReady && !running));
  dot.classList.toggle('running', running);
  $('#shell-login').disabled = running ? false : !(client && selectedDataCenter);
  $('#shell-login').textContent = running ? '停止' : '登录';
}

function updateReadiness() {
  const scopedAccounts = clientAccounts();
  const enabledScopedAccounts = scopedAccounts.filter(account => account.enabled);
  const clientReady = hasClient();
  const centersReady = dataCenters.length > 0;
  const accountsReady = scopedAccounts.length > 0;
  const credentialsChecked = enabledScopedAccounts.length > 0 && enabledScopedAccounts.every(account => account.id in credentialStates);
  const credentialReady = credentialsChecked && enabledScopedAccounts.every(account => credentialStates[account.id] === true);
  const allReady = clientReady && centersReady && accountsReady && credentialReady;
  $('#setup-card').classList.toggle('complete', allReady);
  $('#setup-client').classList.toggle('done', clientReady);
  $('#setup-centers').classList.toggle('done', centersReady);
  $('#setup-account').classList.toggle('done', accountsReady && credentialReady);
  $('#setup-client em').textContent = selectedClient() ? '管理' : '添加';
  $('#setup-client-state').textContent = !selectedClient() ? '尚未添加' : clientReady ? `${selectedClient().remark} 已就绪` : `${selectedClient().remark} 待检查`;
  $('#setup-centers-state').textContent = centersReady ? `${dataCenters.length} 个可用` : selectedClient() ? '尚未读取' : '等待客户端';
  const missingPasswords = enabledScopedAccounts.filter(account => credentialStates[account.id] === false).length;
  $('#setup-account-state').textContent = !accountsReady ? '尚未添加' : !enabledScopedAccounts.length ? '没有启用账号' : !credentialsChecked ? '正在检查密码' : missingPasswords ? `${missingPasswords} 个缺少密码` : `${enabledScopedAccounts.length} 个已就绪`;
  $('#setup-summary').textContent = !selectedClient() ? '先添加这台电脑上的 EAS 客户端。' : !clientReady ? '客户端已保存，正在确认启动能力。' : !centersReady ? '客户端已就绪，下一步读取数据中心。' : !accountsReady ? '最后添加登录账号和密码。' : !enabledScopedAccounts.length ? '启用至少一个账号后即可登录。' : !credentialsChecked ? '正在确认已启用账号的密码。' : !credentialReady ? '补全缺失密码后即可登录。' : '设置已完成。';
  const enabled = enabledCurrentAccounts();
  const runnable = allReady && enabled.length > 0 && enabled.every(account => credentialStates[account.id] === true);
  $('#run-button').disabled = running ? false : !runnable;
  $('#setup-client').disabled = running;
  $('#setup-centers').disabled = running || !clientReady;
  $('#setup-account').disabled = running || !centersReady;
  $('#manual-datacenter').disabled = running || !selectedClient();
  $('#refresh-datacenters').disabled = running || !clientReady;
  $('#add-account').disabled = running || !centersReady;
  $('#choose-client-directory').disabled = running;
  $('#open-client-settings').disabled = running || !selectedClient();
  const status = $('#app-status');
  status.classList.toggle('ready', allReady && !running);
  status.classList.toggle('running', running);
  status.querySelector('span').textContent = running ? '正在登录' : allReady ? '可以登录' : '需要设置';
  renderClientSwitcher();
}

function renderCenters() {
  const client = selectedClient();
  if (!client) {
    dataCenters = [];
    selectedDataCenter = null;
  } else {
    dataCenters = uniqueStrings([...(client.data_centers || []), ...clientAccounts().map(account => account.data_center)]);
    client.data_centers = [...dataCenters];
    if (!selectedDataCenter || !dataCenters.includes(selectedDataCenter)) selectedDataCenter = dataCenters[0] || null;
  }
  $('#datacenter-list').innerHTML = dataCenters.map((center, index) => {
    const count = accounts.filter(account => account.client_id === selectedClientId && account.data_center === center).length;
    return `<button class="center-item ${center === selectedDataCenter ? 'active' : ''}" data-center="${escapeHtml(center)}"><span class="center-icon">${String(index + 1).padStart(2,'0')}</span><span class="center-copy"><strong>${escapeHtml(center)}</strong><small>${count} 个账号</small></span></button>`;
  }).join('') || `<div class="empty-state"><strong>${client ? '还没有数据中心' : '先添加 EAS 客户端'}</strong><p>${client ? '客户端准备好后点击“刷新”。' : '可保存多个版本，之后在顶部快速切换。'}</p></div>`;
  $$('[data-center]').forEach(button => button.onclick = () => {
    selectedDataCenter = button.dataset.center;
    try { localStorage.setItem(clientStorageKey(), selectedDataCenter); } catch {}
    renderCenters(); renderAccounts(); updateReadiness();
  });
  $('#account-title').textContent = selectedDataCenter || '账号';
  $('#datacenter-source').textContent = !client ? '等待客户端' : dataCenters.length ? `${dataCenters.length} 个可用` : '尚未读取';
  $('#account-subtitle').textContent = selectedDataCenter ? `${currentAccounts().length} 个账号 · ${enabledCurrentAccounts().length} 个参与登录` : '选择一个数据中心';
}

function credentialLabel(accountId) {
  const state = credentialStates[accountId];
  if (state === true) return '<span class="credential-state ok">● 密码已保存</span>';
  if (state === false) return '<span class="credential-state warn">● 需要密码</span>';
  return '<span class="credential-state">● 密码未检查</span>';
}

function renderAccounts() {
  const list = currentAccounts();
  $('#account-list').innerHTML = list.map((account, index) => `<div class="account-row">
    <div class="account-main"><span class="account-avatar">${String(index + 1).padStart(2,'0')}</span><span><strong>${escapeHtml(account.name || account.username)}</strong><small>${escapeHtml(account.username)}</small></span></div>
    ${credentialLabel(account.id)}
    <div class="account-actions"><label class="switch" title="是否参与批量登录"><input type="checkbox" data-enabled="${escapeHtml(account.id)}" ${account.enabled ? 'checked' : ''}/><span>启用</span></label><button class="row-button" data-edit="${escapeHtml(account.id)}">编辑</button><button class="row-button login" data-login="${escapeHtml(account.id)}">${running && activeAccountId === account.id ? '停止' : '登录'}</button></div>
  </div>`).join('') || `<div class="empty-state"><strong>${selectedDataCenter ? '这里还没有账号' : selectedClient() ? '先选择数据中心' : '先选择客户端'}</strong><p>${selectedDataCenter ? '添加账号后即可直接登录。' : selectedClient() ? '从左侧选择一个数据中心。' : '账号会绑定到具体客户端。'}</p>${selectedDataCenter ? '<button class="secondary-button" id="empty-add-account">添加第一个账号</button>' : ''}</div>`;
  $('#empty-add-account')?.addEventListener('click', () => openAccountModal());
  $$('[data-enabled]').forEach(input => input.onchange = async () => {
    const account = accounts.find(item => item.id === input.dataset.enabled);
    const previous = account.enabled;
    account.enabled = input.checked;
    const result = await persistConfig();
    if (!result.valid) { account.enabled = previous; input.checked = previous; return toast(result.errors[0]); }
    renderCenters(); updateReadiness();
  });
  $$('[data-edit]').forEach(button => button.onclick = () => openAccountModal(button.dataset.edit));
  $$('[data-login]').forEach(button => button.onclick = () => runSingle(button.dataset.login));
}
