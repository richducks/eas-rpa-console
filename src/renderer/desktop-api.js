(function initializeDesktopApi() {
  const bridge = window.easDesktop;
  if (!bridge) throw new Error('桌面桥接不可用');
  const api = {
    getEnvironment: (...args) => bridge.getEnvironment(...args),
    probeEnvironment: (...args) => bridge.probeEnvironment(...args),
    getConfig: (...args) => bridge.getConfig(...args),
    saveConfig: (...args) => bridge.saveConfig(...args),
    checkCredential: (...args) => bridge.checkCredential(...args),
    storeCredential: (...args) => bridge.storeCredential(...args),
    deleteCredential: (...args) => bridge.deleteCredential(...args),
    revealCredential: (...args) => bridge.revealCredential(...args),
    getPaths: (...args) => bridge.getPaths(...args),
    getLaunchMode: (...args) => bridge.getLaunchMode(...args),
    hideWindow: (...args) => bridge.hideWindow(...args),
    startFoundationRun: (...args) => bridge.startFoundationRun(...args),
    startAccountRun: (...args) => bridge.startAccountRun(...args),
    stopRun: (...args) => bridge.stopRun(...args),
    discoverDataCenters: (...args) => bridge.discoverDataCenters(...args),
    onTaskEvent: (...args) => bridge.onTaskEvent(...args),
    inspectClient: (...args) => bridge.inspectClient(...args),
    getEasSettings: (...args) => bridge.getEasSettings(...args),
    saveEasSettings: (...args) => bridge.saveEasSettings(...args),
    openClientSettings: (...args) => bridge.openClientSettings(...args),
    pickLauncher: (...args) => bridge.pickLauncher(...args),
    pickClientDirectory: (...args) => bridge.pickClientDirectory(...args),
    getDiagnosticPreview: (...args) => bridge.getDiagnosticPreview(...args),
    exportDiagnosticBundle: (...args) => bridge.exportDiagnosticBundle(...args)
  };
  window.easApp = window.easApp || {};
  window.easApp.desktop = Object.freeze(api);
})();
