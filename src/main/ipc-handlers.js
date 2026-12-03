// S2-09：IPC 处理器注册。全部通道处理器集中于此；参数校验/来源策略/日志脱敏由 core/ipc 的 register 统一前置完成。
const os = require('os');
const path = require('path');
const { app, BrowserWindow, dialog } = require('electron');
const { probeEnvironment } = require('../core/environment');
const { checkCredentialReference, getCredential, storeCredential, deleteCredential } = require('../core/credentials');
const { discoverDataCenters } = require('../core/datacenter-discovery');
const { inspectClientDirectory } = require('../core/client-inspector');
const { launchClientSettings } = require('../core/client-settings');
const { readEasConnectionSettings, writeEasConnectionSettings } = require('../core/eas-connection-settings');
const { buildDiagnosticSnapshot, writeDiagnosticBundle } = require('../core/diagnostics');
const { currentPlatform } = require('../platform');

// 探测失败时也返回可用快照（environment 字段降级），保证诊断包始终可导出。
function createDiagnosticSnapshotFactory(context) {
  const { configStore, logger } = context;
  return async function createDiagnosticSnapshot(clientId = null) {
    const config = configStore.load();
    const requestedClientId = String(clientId || config.active_client_id || '').trim() || null;
    let environment;
    try {
      environment = await probeEnvironment(config, { platform: currentPlatform, clientId: requestedClientId });
    } catch (error) {
      environment = {
        timestamp: new Date().toISOString(),
        system: { platform: `${os.type()} ${os.release()}`, architecture: os.arch(), hostname: os.hostname() },
        session: { type: currentPlatform.sessionType || 'unknown' },
        tools: {}, launcher: { configured: Boolean(requestedClientId), readable: false, parsed: false, error: error.message, clientId: requestedClientId },
        capabilities: []
      };
    }
    return buildDiagnosticSnapshot({
      config,
      environment,
      logs: logger.readRecent(200),
      appInfo: { name: 'EAS Cloud 登录', version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, node: process.versions.node }
    });
  };
}

function registerIpcHandlers({ handle, context }) {
  const { configStore, logger, runner, runCoordinator, dataDirectory, javaAssetRoot, launchMode } = context;
  const createDiagnosticSnapshot = createDiagnosticSnapshotFactory(context);

  handle('environment:get', () => ({
    platform: `${os.type()} ${os.release()}`,
    session: currentPlatform.sessionType || process.env.XDG_SESSION_TYPE || '未识别',
    display: currentPlatform.isWindows ? (process.env.SESSIONNAME || 'Windows Desktop') : (process.env.DISPLAY || process.env.WAYLAND_DISPLAY || '未连接'),
    architecture: os.arch(),
    hostname: os.hostname()
  }));

  handle('environment:probe', async (_event, clientId) => {
    const config = configStore.load();
    const result = await probeEnvironment(config, { platform: currentPlatform, clientId });
    logger.write('INFO', 'ENVIRONMENT_PROBED', {
      run_id: null,
      account_id: null,
      stage: 'DISCOVER_ENV',
      status: 'COMPLETE',
      session_type: result.session.type,
      launcher_ready: result.launcher.parsed,
      capabilities: result.capabilities.map(item => ({ id: item.id, available: item.available }))
    });
    return result;
  });

  handle('config:get', () => {
    const config = configStore.load();
    return { config, path: configStore.filePath, recovery: configStore.lastRecovery };
  });
  handle('config:save', (_event, config) => {
    const result = configStore.save(config);
    logger.write(result.valid ? 'INFO' : 'ERROR', result.valid ? 'CONFIG_SAVED' : 'CONFIG_INVALID', {
      run_id: null,
      account_id: null,
      stage: 'CONFIGURE',
      status: result.valid ? 'COMPLETE' : 'FAILED',
      errors: result.errors
    });
    return { ...result, path: configStore.filePath };
  });

  handle('credentials:check', async (_event, accountId) => {
    const account = configStore.load().accounts.find(item => item.id === accountId);
    if (!account) return { available: false, code: 'ACCOUNT_NOT_FOUND' };
    const result = await checkCredentialReference(account.password_keyring_service, account.password_keyring_key);
    logger.write('INFO', 'CREDENTIAL_REFERENCE_CHECKED', {
      run_id: null,
      account_id: account.id,
      stage: 'VALIDATE_CREDENTIAL',
      status: result.available ? 'COMPLETE' : 'FAILED',
      error_code: result.available ? null : result.code
    });
    return result;
  });

  handle('credentials:store', async (_event, request) => {
    const account = configStore.load().accounts.find(item => item.id === request?.accountId);
    if (!account) return { stored: false, code: 'ACCOUNT_NOT_FOUND' };
    const result = await storeCredential(
      account.password_keyring_service,
      account.password_keyring_key,
      request.password,
      `EAS Cloud 登录 · ${account.name || account.id}`
    );
    logger.write(result.stored ? 'INFO' : 'ERROR', result.stored ? 'CREDENTIAL_STORED' : 'CREDENTIAL_STORE_FAILED', {
      run_id: null,
      account_id: account.id,
      stage: 'STORE_CREDENTIAL',
      status: result.stored ? 'COMPLETE' : 'FAILED',
      error_code: result.stored ? null : result.code
    });
    return result;
  });
  handle('credentials:delete', async (_event, accountId) => {
    const account = configStore.load().accounts.find(item => item.id === accountId);
    if (!account) return { deleted: false, code: 'ACCOUNT_NOT_FOUND' };
    const result = await deleteCredential(account.password_keyring_service, account.password_keyring_key);
    logger.write('INFO', 'CREDENTIAL_DELETE_REQUESTED', { run_id: null, account_id: account.id, stage: 'DELETE_CREDENTIAL', status: result.deleted ? 'COMPLETE' : 'SKIPPED', error_code: result.deleted ? null : result.code });
    return result;
  });
  handle('credentials:reveal', async (_event, accountId) => {
    const account = configStore.load().accounts.find(item => item.id === accountId);
    if (!account) return { available: false, code: 'ACCOUNT_NOT_FOUND' };
    const result = await getCredential(account.password_keyring_service, account.password_keyring_key);
    // 明文只经 IPC 返回给渲染层在弹窗内短暂显示；日志只记录结果状态，绝不包含密码内容。
    logger.write(result.available ? 'INFO' : 'ERROR', result.available ? 'CREDENTIAL_REVEALED' : 'CREDENTIAL_REVEAL_FAILED', { run_id: null, account_id: account.id, stage: 'REVEAL_CREDENTIAL', status: result.available ? 'COMPLETE' : 'FAILED', error_code: result.available ? null : result.code });
    return result;
  });

  handle('app:paths', () => ({ userData: dataDirectory, config: configStore.filePath, logs: logger.logDirectory }));
  handle('app:launch-mode', () => launchMode);
  handle('app:hide-window', event => { BrowserWindow.fromWebContents(event.sender)?.hide(); return { hidden: true }; });
  handle('diagnostics:preview', async (_event, clientId) => createDiagnosticSnapshot(clientId));
  handle('diagnostics:export', async (_event, clientId) => {
    const snapshot = await createDiagnosticSnapshot(clientId);
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const result = await dialog.showSaveDialog({
      title: '导出 EAS 诊断包',
      defaultPath: `EAS-Cloud-Diagnostics-${stamp}.zip`,
      filters: [{ name: 'ZIP 诊断包', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePath) return { exported: false, canceled: true };
    const written = writeDiagnosticBundle(result.filePath, snapshot);
    logger.write('INFO', 'DIAGNOSTICS_EXPORTED', { run_id: null, account_id: null, stage: 'DIAGNOSTICS', status: 'COMPLETE', bytes: written.bytes, sha256: written.sha256 });
    return { exported: true, filePath: written.filePath, bytes: written.bytes, sha256: written.sha256, summary: snapshot.summary };
  });
  handle('task:start-foundation', async (_event, selection) => runCoordinator.runDataCenter(configStore.load(), selection));
  handle('task:start-account', async (_event, accountId) => runCoordinator.runAccount(configStore.load(), accountId));
  handle('task:stop', () => runner.stop());
  handle('datacenters:discover', async (_event, clientId) => {
    try {
      const result = await discoverDataCenters(configStore.load(), { clientId, helperJar: path.join(javaAssetRoot, 'attach-helper.jar'), agentJar: path.join(javaAssetRoot, 'datacenter-agent.jar'), platform: currentPlatform });
      logger.write('INFO', 'DATACENTERS_DISCOVERED', { run_id: null, account_id: null, stage: 'DISCOVER_DATACENTERS', status: 'COMPLETE', count: result.dataCenters.length, backend: result.windowBackend });
      return { ok: true, ...result };
    } catch (error) {
      logger.write('ERROR', 'DATACENTER_DISCOVERY_FAILED', { run_id: null, account_id: null, stage: 'DISCOVER_DATACENTERS', status: 'FAILED', error_code: error.code || 'DISCOVERY_FAILED' });
      return { ok: false, code: error.code || 'DISCOVERY_FAILED', message: error.message };
    }
  });

  handle('client:inspect', (_event, directory) => inspectClientDirectory(directory, currentPlatform));
  handle('eas-settings:get', (_event, clientId) => {
    const client = configStore.load().clients.find(item => item.id === clientId);
    try { return { ok: true, ...readEasConnectionSettings(client) }; }
    catch (error) { return { ok: false, code: error.code || 'EAS_SETTINGS_READ_FAILED', message: error.message }; }
  });
  handle('eas-settings:save', (_event, request) => {
    const client = configStore.load().clients.find(item => item.id === request?.clientId);
    try {
      const result = writeEasConnectionSettings(client, request?.values || {}, { dryRun: request?.dryRun === true });
      if (!result.preview) logger.write('INFO', 'EAS_CONNECTION_SETTINGS_SAVED', { run_id: null, account_id: null, stage: 'CONFIGURE_CLIENT', status: 'COMPLETE', client_id: request?.clientId, changed: result.changed, change_count: result.changes.length });
      return { ok: true, ...result };
    } catch (error) {
      logger.write('ERROR', 'EAS_CONNECTION_SETTINGS_FAILED', { run_id: null, account_id: null, stage: 'CONFIGURE_CLIENT', status: 'FAILED', client_id: request?.clientId, error_code: error.code || 'EAS_SETTINGS_SAVE_FAILED' });
      return { ok: false, code: error.code || 'EAS_SETTINGS_SAVE_FAILED', message: error.message };
    }
  });
  handle('client:open-settings', (_event, clientId) => {
    const client = configStore.load().clients.find(item => item.id === clientId);
    try {
      const result = launchClientSettings(client, { platform: currentPlatform });
      logger.write('INFO', 'CLIENT_SETTINGS_OPENED', { run_id: null, account_id: null, stage: 'CONFIGURE_CLIENT', status: 'COMPLETE', client_id: clientId, source: result.source });
      return result;
    } catch (error) {
      logger.write('ERROR', 'CLIENT_SETTINGS_OPEN_FAILED', { run_id: null, account_id: null, stage: 'CONFIGURE_CLIENT', status: 'FAILED', client_id: clientId, error_code: error.code || 'SETTINGS_OPEN_FAILED' });
      return { launched: false, code: error.code || 'SETTINGS_OPEN_FAILED', message: error.message };
    }
  });

  handle('launcher:pick', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择 EAS Cloud 启动器',
      properties: ['openFile'],
      filters: [
        currentPlatform.launcherFilter,
        { name: '全部文件', extensions: ['*'] }
      ]
    });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('client-directory:pick', async () => {
    const result = await dialog.showOpenDialog({ title: '选择 EAS 根目录、client 目录或 bin 目录', properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
}

module.exports = { registerIpcHandlers };
