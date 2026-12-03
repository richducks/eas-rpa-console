// S2-11 拆分：环境诊断、诊断包导出、内置 EAS 连接配置读写。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, addLog, clientVersionLabel, desktop, escapeHtml, launcherReady:writable, launcherReadyClientId:writable, selectedClient, selectedClientId, toast, updateReadiness */
/* exported exportDiagnostics, loadEasSettings, saveEasSettings */
/* exported launcherReady, launcherReadyClientId */
async function probeEnvironment() {
  const summary = $('#diagnostic-summary');
  if (!selectedClient()) {
    launcherReady = false; launcherReadyClientId = null; updateReadiness();
    summary.classList.remove('good'); summary.innerHTML = '<strong>需要先添加客户端</strong><p>返回“登录”页添加一个 EAS 客户端目录。</p>';
    $('#environment-grid').innerHTML = ''; $('#capability-list').innerHTML = ''; return;
  }
  const probingClientId = selectedClientId;
  summary.classList.remove('good'); summary.innerHTML = '<strong>正在检查运行环境…</strong><p>不会修改 EAS 配置。</p>';
  try {
    const env = await desktop.probeEnvironment(probingClientId);
    if (probingClientId !== selectedClientId) return;
    const ready = Boolean(env.launcher?.parsed); launcherReady = ready; launcherReadyClientId = probingClientId; updateReadiness();
    summary.classList.toggle('good', ready);
    summary.innerHTML = `<strong>${ready ? '当前客户端已准备好' : '当前客户端需要检查'}</strong><p>${ready ? `${escapeHtml(selectedClient()?.remark || '')} 可以启动；若仍无法登录，再看下面能力项。` : escapeHtml(env.launcher?.error || '请检查客户端路径。')}</p>`;
    $('#environment-grid').innerHTML = [['客户端',selectedClient()?.remark || '未命名'],['版本',clientVersionLabel(selectedClient())],['桌面会话',env.session.type],['启动器',ready?'已准备':'未准备']].map(([label,value]) => `<article class="diagnostic-card card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`).join('');
    $('#capability-list').innerHTML = (env.capabilities || []).map(item => `<div class="capability-row ${item.available ? 'ok' : ''}"><span class="capability-dot"></span><div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.detail)}</small></div><span class="capability-status">${escapeHtml(item.status)}</span></div>`).join('');
    addLog('INFO', `环境诊断完成：client=${selectedClient()?.remark || probingClientId}, launcher=${ready ? 'ready' : 'not-ready'}`);
  } catch (error) { if (probingClientId === selectedClientId) { launcherReady = false; launcherReadyClientId = probingClientId; updateReadiness(); summary.innerHTML = `<strong>诊断失败</strong><p>${escapeHtml(error.message)}</p>`; addLog('WARN', `环境诊断失败：${error.message}`); } }
}

async function exportDiagnostics() {
  const button = $('#export-diagnostics');
  const state = $('#diagnostic-export-state');
  const previousText = button.textContent;
  button.disabled = true;
  button.textContent = '正在导出…';
  try {
    const result = await desktop.exportDiagnosticBundle(selectedClientId);
    if (!result.exported) {
      if (!result.canceled) toast(result.message || '当前环境不能导出诊断包');
      return;
    }
    const size = result.bytes ? `${Math.max(1, Math.round(result.bytes / 1024))} KB` : '已生成';
    state.textContent = `最近一次诊断包已导出（${size}），账号、主机名与凭据字段已脱敏。`;
    toast('诊断包已导出');
  } catch (error) {
    addLog('WARN', `诊断包导出失败：${error.message}`);
    toast('诊断包导出失败');
  } finally {
    button.disabled = false;
    button.textContent = previousText;
  }
}

async function loadEasSettings() {
  const client = selectedClient();
  if (!client) return;
  const result = await desktop.getEasSettings(client.id);
  if (!result?.ok) {
    $('#eas-settings-path').textContent = result?.message || '无法读取 EAS 配置';
    return;
  }
  const values = result.values || {};
  $('#eas-settings-path').textContent = result.filePath || '';
  $('#eas-update-server').value = values.UPDATE_SERVER || '';
  $('#eas-server').value = values.EAS_SERVER || '';
  $('#eas-initial-heap').value = values.JVM_INITIAL_HEAPSIZE || '';
  $('#eas-max-heap').value = values.JVM_MAX_HEAPSIZE || '';
  $('#eas-ondemand-update').checked = String(values.ONDEMAND_UPDATE).toLowerCase() === 'true';
  $('#eas-enable-cdn').checked = String(values.ENABLE_CDN).toLowerCase() === 'true';
  $('#eas-preheat-client').checked = String(values.preheatClient).toLowerCase() === 'true';
  $('#eas-https-update').checked = String(values.HTTPS_UPDATE).toLowerCase() === 'true';
}

async function saveEasSettings(event) {
  event.preventDefault();
  const client = selectedClient();
  if (!client) return toast('请先选择 EAS 客户端');
  const values = {
    UPDATE_SERVER: $('#eas-update-server').value,
    EAS_SERVER: $('#eas-server').value,
    JVM_INITIAL_HEAPSIZE: $('#eas-initial-heap').value,
    JVM_MAX_HEAPSIZE: $('#eas-max-heap').value,
    ONDEMAND_UPDATE: $('#eas-ondemand-update').checked,
    ENABLE_CDN: $('#eas-enable-cdn').checked,
    preheatClient: $('#eas-preheat-client').checked,
    HTTPS_UPDATE: $('#eas-https-update').checked
  };
  const result = await desktop.saveEasSettings(client.id, values);
  if (!result?.ok) return toast(result?.message || 'EAS 配置保存失败');
  toast(result.changed ? 'EAS 配置已保存' : 'EAS 配置没有变化');
  addLog('INFO', `EAS 连接配置已保存：${client.remark || client.id}`);
  await probeEnvironment();
}
