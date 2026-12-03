const { execFile, execFileSync } = require('child_process');
const { promisify } = require('util');
const { collectDescendants, createKeyringCredentialStore, runCredentialTool, createProcessPort, stopPosixProcess } = require('./shared');

const execFileAsync = promisify(execFile);

// macOS Keychain（S2-03）：keytar 原生模块不可用时的后备，经 `security` CLI 访问通用密码项。
// 密码只经 stdin 交给 `add-generic-password -w`（末位 -w 从标准输入读取），不进入命令行。实机未验证。
// security 退出码：44 = 钥匙串中找不到对应项。
const KEYCHAIN_NOT_FOUND = 44;

function createMacosKeychainStore({ spawnImpl = null } = {}) {
  const run = (args, options) => runCredentialTool('security', args, { ...(spawnImpl ? { spawnImpl } : {}), ...options });
  return Object.freeze({
    async check(service, key) {
      const result = await run(['find-generic-password', '-s', service, '-a', key]);
      if (result.ok) return { available: true, code: 'CREDENTIAL_AVAILABLE', backend: 'keychain-cli' };
      return { available: false, code: result.code === 'UNAVAILABLE' ? 'KEYCHAIN_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_CHECK_TIMEOUT' : result.exitCode === KEYCHAIN_NOT_FOUND ? 'CREDENTIAL_MISSING' : 'CREDENTIAL_READ_FAILED' };
    },
    async get(service, key) {
      const result = await run(['find-generic-password', '-s', service, '-a', key, '-w'], { capture: true });
      if (result.ok) return { available: true, password: result.output.replace(/\r?\n$/, ''), backend: 'keychain-cli' };
      return { available: false, code: result.code === 'UNAVAILABLE' ? 'KEYCHAIN_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_READ_TIMEOUT' : result.exitCode === KEYCHAIN_NOT_FOUND ? 'CREDENTIAL_MISSING' : 'CREDENTIAL_READ_FAILED' };
    },
    async store(service, key, password, label = 'EAS RPA credential') {
      if (typeof password !== 'string' || !password.length) return { stored: false, code: 'PASSWORD_REQUIRED' };
      const result = await run(['add-generic-password', '-U', '-s', service, '-a', key, '-l', label, '-w'], { input: password, timeoutMs: 15000 });
      return { stored: result.ok, code: result.ok ? 'CREDENTIAL_STORED' : result.code === 'UNAVAILABLE' ? 'KEYCHAIN_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_STORE_TIMEOUT' : 'CREDENTIAL_STORE_FAILED', backend: 'keychain-cli' };
    },
    async delete(service, key) {
      const result = await run(['delete-generic-password', '-s', service, '-a', key]);
      return { deleted: result.ok, code: result.ok ? 'CREDENTIAL_DELETED' : result.code === 'UNAVAILABLE' ? 'KEYCHAIN_UNAVAILABLE' : result.exitCode === KEYCHAIN_NOT_FOUND ? 'CREDENTIAL_MISSING' : 'CREDENTIAL_DELETE_FAILED', backend: 'keychain-cli' };
    }
  });
}

function createMacosAdapter({ rawPlatform = 'darwin', environment = process.env } = {}) {
  return {
    rawPlatform,
    id: 'macos',
    isWindows: false,
    isLinux: false,
    isMac: true,
    defaultDesktopFile: null,
    defaultClientDirectory: null,
    startupScriptName: 'client.sh',
    javaExecutableName: 'java',
    classPathDelimiter: ':',
    sessionType: 'macos',
    supportsAtspi: false,
    environmentCommands: ['python3', 'java'],
    launcherFilter: { name: '启动器', extensions: ['command', 'sh'] },
    shouldQuitOnAllWindowsClosed: false,
    loginVerificationMode: 'window-close',
    credentials: createKeyringCredentialStore({ allowSecretTool: false, fallbackStore: createMacosKeychainStore() }),
    commandProbe(command) { return { executable: 'sh', args: ['-c', 'command -v "$1"', 'probe', command] }; },
    wrapStartupScript(startupScript) { return { executable: '/bin/sh', args: [startupScript] }; },
    async commandExists(command) {
      const probe = this.commandProbe(command);
      try { await execFileAsync(probe.executable, probe.args, { timeout: 2500 }); return true; } catch { return false; }
    },
    async detectSession() { return { type: 'macos', evidence: { display: environment.DISPLAY || null } }; },
    async probeAccessibility() { return { dogtail: false, atspi: false }; },
    describeCapabilities({ launcher }) {
      return [
        { id: 'process', name: 'EAS 启动', available: launcher.parsed, status: launcher.parsed ? '实验' : '需配置', detail: '仅保留 POSIX 启动入口，尚未完成 EAS 实机验收' },
        { id: 'window', name: '登录窗口', available: false, status: '未验收', detail: 'macOS 自动登录暂不宣称可用' },
        { id: 'credential', name: '密码保护', available: true, status: 'Keychain', detail: '通过 keytar 接入系统 Keychain' }
      ];
    },
    async findLoginWindow() { return null; },
    async concealLoginWindow() { return { hidden: false, code: 'WINDOW_HIDE_UNSUPPORTED' }; },
    ...createProcessPort(),
    stopProcess: stopPosixProcess,
    descendants(rootPid) {
      let output = '';
      try { output = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }); }
      catch { return []; }
      const rows = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
        const match = line.match(/^(\d+)\s+(\d+)\s+(.*)$/);
        return match ? { pid: Number(match[1]), ppid: Number(match[2]), command: match[3] } : null;
      }).filter(Boolean);
      return collectDescendants(rows, rootPid);
    },
    // S2-04：ps lstart 为固定 24 字符（"Www Mmm dd hh:mm:ss yyyy"），其后为命令行。macOS 实机未验证。
    processIdentity(pid) {
      const numeric = Number(pid);
      if (!Number.isInteger(numeric) || numeric <= 0) return null;
      let output = '';
      try { output = execFileSync('ps', ['-o', 'lstart=,command=', '-p', String(numeric)], { encoding: 'utf8', timeout: 3000 }); }
      catch { return null; }
      const line = output.trim();
      if (!line) return null;
      const startedAt = Date.parse(line.slice(0, 24));
      return { pid: numeric, startedAt: Number.isNaN(startedAt) ? null : startedAt, command: line.slice(24).trim() || null };
    }
  };
}

module.exports = { createMacosAdapter, createMacosKeychainStore };
