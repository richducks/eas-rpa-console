// S2-11 拆分：数据中心读取、手动新增与数据中心弹窗。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global $, clientStorageKey, dataCenters:writable, desktop, hasClient, openClientEditor, persistConfig, probeEnvironment, renderAccounts, renderCenters, renderClientSwitcher, selectedClient, selectedClientId, selectedDataCenter:writable, toast, uniqueStrings, updateReadiness */
/* exported addManualDatacenter, refreshDataCenters */
async function refreshDataCenters() {
  if (!selectedClient()) return openClientEditor();
  if (!hasClient()) { await probeEnvironment(); if (!hasClient()) return toast('当前客户端尚未准备好，请检查路径'); }
  $('#datacenter-source').textContent = '正在读取…';
  const button = $('#refresh-datacenters');
  button.disabled = true;
  try {
    const result = await desktop.discoverDataCenters(selectedClientId);
    if (!result.ok) {
      $('#datacenter-source').textContent = '读取失败';
      toast(result.message || '数据中心读取失败，可手动添加');
      if (result.code === 'DATACENTER_CONFIG_NOT_FOUND' || result.code === 'WEB_MANUAL_CANCELLED') openDatacenterModal();
      return;
    }
    dataCenters = uniqueStrings(result.dataCenters || []);
    const client = selectedClient();
    if (client) client.data_centers = [...dataCenters];
    $('#datacenter-source').textContent = `${dataCenters.length} 个可用`;
    await persistConfig();
    selectedDataCenter = dataCenters.includes(selectedDataCenter) ? selectedDataCenter : dataCenters[0] || null;
    try { if (selectedDataCenter) localStorage.setItem(clientStorageKey(), selectedDataCenter); } catch {}
    renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness();
    toast(`已读取 ${dataCenters.length} 个数据中心`);
  } finally { button.disabled = false; }
}

function openDatacenterModal() {
  if (!selectedClient()) return toast('请先选择客户端');
  $('#datacenter-form').reset();
  $('#datacenter-modal').classList.add('open');
  $('#datacenter-modal').setAttribute('aria-hidden', 'false');
  $('#datacenter-form').elements.name.focus();
}

function closeDatacenterModal() {
  $('#datacenter-modal').classList.remove('open');
  $('#datacenter-modal').setAttribute('aria-hidden', 'true');
}

async function addManualDatacenter(event) {
  event.preventDefault();
  const client = selectedClient();
  if (!client) return toast('请先选择客户端');
  const name = String(new FormData(event.currentTarget).get('name') || '').trim();
  if (!name) return;
  const previous = [...dataCenters];
  dataCenters = uniqueStrings([...dataCenters, name]);
  client.data_centers = [...dataCenters];
  selectedDataCenter = name;
  const saved = await persistConfig();
  if (!saved.valid) { dataCenters = previous; client.data_centers = previous; return toast(saved.errors[0]); }
  try { localStorage.setItem(clientStorageKey(), name); } catch {}
  closeDatacenterModal(); renderClientSwitcher(); renderCenters(); renderAccounts(); updateReadiness(); toast('数据中心已添加');
}
