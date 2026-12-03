// S2-11 拆分：客户端管理（列表、编辑、目录探测、激活、删除）与客户端表单提交。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, $$, accounts, appConfig, clientDeleteArmed:writable, clientInspection:writable, clientVersionLabel, clients:writable, desktop, escapeHtml, launcherReady:writable, launcherReadyClientId:writable, persistConfig, probeEnvironment, renderAccounts, renderCenters, renderClientSwitcher, running, selectedClient, selectedClientId:writable, syncSelectedClientData, toast, updateReadiness */
/* exported closeClientManager, deleteCurrentClient, openClientManager */
/* exported launcherReady, launcherReadyClientId */
function renderClientManager() {
  const list = $('#client-manager-list');
  list.innerHTML = clients.length ? clients.map((client, index) => {
    const linked = accounts.filter(account => account.client_id === client.id).length;
    const pathText = client.client_directory || client.desktop_file || '自定义启动命令';
    return `<article class="client-manager-row ${client.id === selectedClientId ? 'active' : ''}">
      <span class="client-manager-icon">${String(index + 1).padStart(2,'0')}</span>
      <div class="client-manager-copy"><strong>${escapeHtml(client.remark)}</strong><small>${escapeHtml(clientVersionLabel(client))} · ${linked} 个账号 · ${escapeHtml(pathText)}</small></div>
      <div class="client-manager-actions">${client.id === selectedClientId ? '<button class="row-button" disabled>当前</button>' : `<button class="row-button login" data-use-client="${escapeHtml(client.id)}">使用</button>`}<button class="row-button" data-edit-client="${escapeHtml(client.id)}">编辑</button></div>
    </article>`;
  }).join('') : '<div class="client-manager-empty"><strong>还没有保存客户端</strong><p>先添加一个常用 EAS 安装目录。以后切换版本只需要一次点击。</p></div>';
  $$('[data-use-client]').forEach(button => button.onclick = async () => { await activateClient(button.dataset.useClient); renderClientManager(); });
  $$('[data-edit-client]').forEach(button => button.onclick = () => openClientEditor(button.dataset.editClient));
}

function openClientManager() {
  renderClientManager();
  $('#client-modal').classList.add('open');
  $('#client-modal').setAttribute('aria-hidden', 'false');
}

function closeClientManager() {
  $('#client-modal').classList.remove('open');
  $('#client-modal').setAttribute('aria-hidden', 'true');
}

async function inspectClientFormDirectory(directory) {
  const box = $('#client-inspection');
  clientInspection = null;
  box.classList.remove('good', 'bad');
  box.innerHTML = '<strong>正在识别客户端…</strong><small>检查启动文件和版本信息。</small>';
  const result = await desktop.inspectClient(directory);
  clientInspection = result;
  box.classList.toggle('good', result.valid === true);
  box.classList.toggle('bad', result.valid === false);
  if (result.valid) {
    $('#client-form').elements.clientDirectory.value = result.clientDirectory || directory;
    const version = result.detectedVersion ? `EAS ${result.detectedVersion}` : 'EAS 兼容模式';
    box.innerHTML = `<strong>${escapeHtml(version)} · 目录有效</strong><small>${escapeHtml(result.clientDirectory || directory)}${result.versionSource ? ` · 版本来源：${escapeHtml(result.versionSource)}` : ''}</small>`;
    if (!$('#client-form').elements.remark.value.trim()) $('#client-form').elements.remark.value = result.detectedVersion ? `EAS ${result.detectedVersion}` : 'EAS 客户端';
  } else {
    box.innerHTML = `<strong>目录不可用</strong><small>${escapeHtml(result.message || '请选择有效的 EAS 客户端目录')}</small>`;
  }
  return result;
}

function openClientEditor(clientId = null) {
  const form = $('#client-form');
  form.reset();
  const client = clientId ? clients.find(item => item.id === clientId) : null;
  form.elements.clientId.value = client?.id || '';
  form.elements.remark.value = client?.remark || '';
  form.elements.clientDirectory.value = client?.client_directory || '';
  form.elements.desktopFile.value = client?.desktop_file || '';
  $('#client-editor-title').textContent = client ? '编辑客户端' : '添加客户端';
  const deleteButton = $('#delete-client');
  deleteButton.hidden = !client;
  deleteButton.textContent = '删除客户端';
  deleteButton.classList.remove('armed');
  clientDeleteArmed = false;
  clientInspection = client ? { valid: true, clientDirectory: client.client_directory, detectedVersion: client.detected_version, compatibility: clientVersionLabel(client) } : null;
  const box = $('#client-inspection');
  box.classList.remove('good', 'bad');
  if (client) {
    box.classList.add('good');
    box.innerHTML = `<strong>${escapeHtml(clientVersionLabel(client))}</strong><small>${escapeHtml(client.client_directory || client.desktop_file || '自定义启动方式')}</small>`;
  } else box.innerHTML = '<strong>等待选择目录</strong><small>识别不到具体版本时仍可按 EAS 兼容模式使用。</small>';
  $('#client-editor-modal').classList.add('open');
  $('#client-editor-modal').setAttribute('aria-hidden', 'false');
  form.elements.remark.focus();
}

function closeClientEditor() {
  $('#client-editor-modal').classList.remove('open');
  $('#client-editor-modal').setAttribute('aria-hidden', 'true');
  clientInspection = null;
}

async function activateClient(clientId, { save = true, probe = true } = {}) {
  if (running) return;
  const client = clients.find(item => item.id === clientId);
  if (!client) return;
  selectedClientId = client.id;
  appConfig.active_client_id = client.id;
  launcherReady = false;
  launcherReadyClientId = null;
  syncSelectedClientData();
  if (save) {
    const saved = await persistConfig();
    if (!saved.valid) return toast(saved.errors[0]);
  }
  renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness();
  if (probe) await probeEnvironment();
}

async function deleteCurrentClient() {
  const clientId = String($('#client-form').elements.clientId.value || '');
  const client = clients.find(item => item.id === clientId);
  if (!client) return;
  const linkedAccounts = accounts.filter(account => account.client_id === client.id).length;
  if (linkedAccounts) return toast(`此客户端还有 ${linkedAccounts} 个账号，请先删除或迁移账号`);
  if (!clientDeleteArmed) {
    clientDeleteArmed = true;
    $('#delete-client').textContent = '再次点击删除';
    $('#delete-client').classList.add('armed');
    return toast('再次点击“删除客户端”确认此操作');
  }
  const snapshot = [...clients];
  clients = clients.filter(item => item.id !== client.id);
  if (selectedClientId === client.id) selectedClientId = clients[0]?.id || null;
  const saved = await persistConfig();
  if (!saved.valid) { clients = snapshot; return toast(saved.errors[0]); }
  closeClientEditor();
  syncSelectedClientData(); launcherReady = false; launcherReadyClientId = null;
  renderClientManager(); renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness();
  if (selectedClient()) await probeEnvironment();
  toast('客户端已删除');
}

$('#client-form').onsubmit = async event => {
  event.preventDefault();
  if (running) return;
  const form = event.currentTarget;
  const clientId = String(form.elements.clientId.value || '');
  const remark = String(form.elements.remark.value || '').trim();
  const directory = String(form.elements.clientDirectory.value || '').trim();
  const desktopFile = String(form.elements.desktopFile.value || '').trim() || null;
  if (!remark) return toast('请填写客户端备注');
  if (!directory && !desktopFile) return toast('请选择客户端目录，或在高级启动方式中指定启动器');
  let inspection = clientInspection;
  if (directory && (!inspection?.valid || inspection.clientDirectory !== directory)) inspection = await inspectClientFormDirectory(directory);
  if (directory && !inspection?.valid) return toast(inspection?.message || '客户端目录不可用');
  const existingIndex = clients.findIndex(item => item.id === clientId);
  const existing = existingIndex >= 0 ? clients[existingIndex] : null;
  const id = existing?.id || `client-${Date.now().toString(36)}`;
  const next = {
    id,
    remark,
    client_directory: directory ? (inspection?.clientDirectory || directory) : null,
    desktop_file: desktopFile,
    command: existing?.command && directory === (existing.client_directory || '') && desktopFile === (existing.desktop_file || null) ? existing.command : null,
    working_directory: existing?.working_directory || null,
    detected_version: directory ? (inspection?.detectedVersion || null) : (existing?.detected_version || null),
    data_centers: existing?.data_centers || []
  };
  const snapshot = [...clients];
  if (existingIndex >= 0) clients[existingIndex] = next; else clients.push(next);
  selectedClientId = id;
  launcherReady = false; launcherReadyClientId = null;
  const saved = await persistConfig();
  if (!saved.valid) { clients = snapshot; return toast(saved.errors[0]); }
  closeClientEditor(); syncSelectedClientData(); renderClientManager(); renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness();
  await probeEnvironment();
  toast(existing ? '客户端已更新' : '客户端已添加，下一步读取数据中心');
};
