// S2-11 拆分：应用状态（配置/客户端/账号/数据中心/运行态）与基于状态的只读选择器。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global uniqueStrings */
/* exported activeAccountId, appConfig, authenticatedAccount, clientDeleteArmed, clientInspection, clientVersionLabel, credentialStates, deleteArmed, desktop, enabledCurrentAccounts, hasClient, logs, runTimeline, running, stageLabels, syncSelectedClientData, workspaceModules, workspacePage */
const desktop = window.easApp.desktop;
const runTimeline = window.easApp.runState;
const stageLabels = window.easApp.stageLabels;

let appConfig = null;
let clients = [];
let selectedClientId = null;
let accounts = [];
let dataCenters = [];
let selectedDataCenter = null;
let running = false;
let activeAccountId = null;
let credentialStates = {};
let launcherReady = false;
let launcherReadyClientId = null;
let logs = [];
let deleteArmed = false;
let clientDeleteArmed = false;
let clientInspection = null;
let authenticatedAccount = null;
let workspacePage = 'home';

const workspaceModules = [
  { id: 'finance', icon: '财', title: '财务会计', description: '总账、应收、应付等业务入口', state: '规划接入' },
  { id: 'sales', icon: '销', title: '销售管理', description: '销售订单、出库与结算业务', state: '规划接入' },
  { id: 'purchase', icon: '采', title: '采购管理', description: '采购订单、收货与结算业务', state: '规划接入' },
  { id: 'inventory', icon: '存', title: '库存管理', description: '库存查询、调拨与出入库业务', state: '规划接入' },
  { id: 'assets', icon: '资', title: '固定资产', description: '资产卡片、变动与折旧业务', state: '规划接入' },
  { id: 'reports', icon: '报', title: '报表中心', description: '财务及经营报表统一入口', state: '规划接入' }
];

function selectedClient() {
  return clients.find(client => client.id === selectedClientId) || null;
}

function clientAccounts(clientId = selectedClientId) {
  return accounts.filter(account => account.client_id === clientId);
}

function hasClient() {
  return Boolean(selectedClient() && launcherReady && launcherReadyClientId === selectedClientId);
}

function clientStorageKey(clientId = selectedClientId) {
  return `eas-selected-datacenter:${clientId || 'none'}`;
}

function syncSelectedClientData() {
  const client = selectedClient();
  const accountCenters = clientAccounts().map(account => account.data_center);
  dataCenters = uniqueStrings([...(client?.data_centers || []), ...accountCenters]);
  if (client) client.data_centers = [...dataCenters];
  let saved = null;
  try { saved = localStorage.getItem(clientStorageKey()); } catch {}
  selectedDataCenter = saved && dataCenters.includes(saved) ? saved : dataCenters[0] || accountCenters[0] || null;
}

function currentAccounts() {
  return accounts.filter(account => account.client_id === selectedClientId && account.data_center === selectedDataCenter);
}

function enabledCurrentAccounts() {
  return currentAccounts().filter(account => account.enabled);
}

function clientVersionLabel(client) {
  if (!client) return '尚未选择';
  return client.detected_version ? `EAS ${client.detected_version}` : 'EAS 兼容模式';
}
