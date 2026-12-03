const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('easDesktop', {
  getEnvironment: () => ipcRenderer.invoke('environment:get'),
  probeEnvironment: (clientId) => ipcRenderer.invoke('environment:probe', clientId),
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (config) => ipcRenderer.invoke('config:save', config),
  checkCredential: (accountId) => ipcRenderer.invoke('credentials:check', accountId),
  storeCredential: (accountId, password) => ipcRenderer.invoke('credentials:store', { accountId, password }),
  deleteCredential: (accountId) => ipcRenderer.invoke('credentials:delete', accountId),
  revealCredential: (accountId) => ipcRenderer.invoke('credentials:reveal', accountId),
  getPaths: () => ipcRenderer.invoke('app:paths'),
  getLaunchMode: () => ipcRenderer.invoke('app:launch-mode'),
  hideWindow: () => ipcRenderer.invoke('app:hide-window'),
  getDiagnosticPreview: (clientId) => ipcRenderer.invoke('diagnostics:preview', clientId),
  exportDiagnosticBundle: (clientId) => ipcRenderer.invoke('diagnostics:export', clientId),
  startFoundationRun: (selection) => ipcRenderer.invoke('task:start-foundation', selection),
  startAccountRun: (accountId) => ipcRenderer.invoke('task:start-account', accountId),
  stopRun: () => ipcRenderer.invoke('task:stop'),
  discoverDataCenters: (clientId) => ipcRenderer.invoke('datacenters:discover', clientId),
  onTaskEvent: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('task:event', wrapped);
    return () => ipcRenderer.removeListener('task:event', wrapped);
  },
  inspectClient: (directory) => ipcRenderer.invoke('client:inspect', directory),
  getEasSettings: (clientId) => ipcRenderer.invoke('eas-settings:get', clientId),
  saveEasSettings: (clientId, values) => ipcRenderer.invoke('eas-settings:save', { clientId, values }),
  openClientSettings: (clientId) => ipcRenderer.invoke('client:open-settings', clientId),
  pickLauncher: () => ipcRenderer.invoke('launcher:pick'),
  pickClientDirectory: () => ipcRenderer.invoke('client-directory:pick')
});
