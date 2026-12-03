const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseDesktopFile } = require('./desktop-file');
const { resolveClientDirectory } = require('./launcher');
const { currentPlatform } = require('../platform');

const SETTINGS_DESKTOP_NAME = 'EASCloudSetting.desktop';

function settingsDesktopPath(homeDirectory = os.homedir()) {
  return path.join(homeDirectory, 'kingdee', SETTINGS_DESKTOP_NAME);
}

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function executableScriptSpec(scriptPath, source, displayName = 'EASCloud Setting') {
  try { fs.accessSync(scriptPath, fs.constants.X_OK); }
  catch { throw failure('EAS 配置脚本 set-url.sh 不可执行', 'SETTINGS_SCRIPT_NOT_EXECUTABLE'); }
  return {
    executable: scriptPath,
    args: [],
    workingDirectory: path.dirname(scriptPath),
    source,
    displayName
  };
}

function resolveDesktopSettingsSpec(desktopFile) {
  const parsed = parseDesktopFile(desktopFile);
  const executable = parsed.argv[0];
  if (!['sh', '/bin/sh'].includes(executable)) throw failure('EAS 配置启动器不是受支持的 shell 脚本入口', 'SETTINGS_LAUNCHER_UNSUPPORTED');
  const scriptToken = parsed.argv[1];
  if (!scriptToken) throw failure('EAS 配置启动器缺少 set-url.sh', 'SETTINGS_SCRIPT_MISSING');
  const scriptPath = path.resolve(parsed.workingDirectory, scriptToken);
  if (path.basename(scriptPath) !== 'set-url.sh' || !fs.existsSync(scriptPath)) throw failure('EAS 配置脚本 set-url.sh 不存在', 'SETTINGS_SCRIPT_MISSING');
  return executableScriptSpec(scriptPath, desktopFile, parsed.name || 'EASCloud Setting');
}

function resolveClientSettingsSpec(client, options = {}) {
  const platform = options.platform || currentPlatform;
  if (!client) throw failure('未选择 EAS 客户端', 'CLIENT_NOT_SELECTED');
  if (!platform.isLinux) throw failure('当前仅 Linux EAS 客户端提供连接配置入口', 'SETTINGS_UNSUPPORTED');

  const clientDirectory = resolveClientDirectory(client, client.working_directory || process.cwd());
  if (clientDirectory) {
    const scriptPath = path.join(clientDirectory, 'bin', 'set-url.sh');
    if (fs.existsSync(scriptPath)) {
      return executableScriptSpec(scriptPath, scriptPath);
    }
  }

  const desktopFile = options.desktopFile || settingsDesktopPath(options.homeDirectory);
  if (desktopFile && fs.existsSync(desktopFile)) return resolveDesktopSettingsSpec(desktopFile);
  throw failure('没有找到 EAS 客户端连接配置工具（bin/set-url.sh）', 'SETTINGS_NOT_FOUND');
}

function launchClientSettings(client, options = {}) {
  const spec = resolveClientSettingsSpec(client, options);
  const spawnImpl = options.spawnImpl || (options.platform || currentPlatform).spawnProcess;
  const child = spawnImpl(spec.executable, spec.args, {
    cwd: spec.workingDirectory,
    env: options.environment || process.env,
    shell: false,
    detached: false,
    stdio: 'ignore'
  });
  if (typeof child.unref === 'function') child.unref();
  return { launched: true, pid: child.pid || null, source: spec.source, displayName: spec.displayName };
}

module.exports = { SETTINGS_DESKTOP_NAME, settingsDesktopPath, resolveClientSettingsSpec, launchClientSettings };
