const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

function collectDescendants(rows, rootPid) {
  const result = [];
  const parents = new Set([Number(rootPid)]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (parents.has(row.ppid) && !parents.has(row.pid)) {
        parents.add(row.pid);
        result.push(row);
        changed = true;
      }
    }
  }
  return result;
}

function loadKeytar() {
  try { return require('keytar'); } catch { return null; }
}

// 通用凭据 CLI 调用：密码只经 stdin 传递，绝不进入命令行参数；超时只结束本函数启动的子进程。
function runCredentialTool(command, args, { input = null, capture = false, timeoutMs = 5000, spawnImpl = spawn } = {}) {
  return new Promise(resolve => {
    const child = spawnImpl(command, args, { stdio: [input == null ? 'ignore' : 'pipe', capture ? 'pipe' : 'ignore', 'ignore'] });
    let output = '';
    let settled = false;
    const finish = result => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish({ ok: false, code: 'TIMEOUT', exitCode: null, output }); }, timeoutMs);
    if (capture) child.stdout.on('data', chunk => { output += chunk.toString('utf8'); });
    child.once('error', error => finish({ ok: false, code: error.code === 'ENOENT' ? 'UNAVAILABLE' : 'FAILED', exitCode: null, output }));
    child.once('exit', code => finish({ ok: code === 0, code: code === 0 ? 'OK' : 'NOT_FOUND', exitCode: code, output }));
    if (input != null) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

function createKeyringCredentialStore({ allowSecretTool = false, fallbackStore = null, loadKeytarImpl = loadKeytar, spawnImpl = spawn } = {}) {
  // keytar 不可用且不允许 secret-tool 时，交给 fallbackStore（如 macOS Keychain CLI）；都没有则安全失败，绝不落明文。
  const viaFallback = (method, args, unavailable) => (fallbackStore && typeof fallbackStore[method] === 'function' ? fallbackStore[method](...args) : unavailable);
  return Object.freeze({
    async check(service, key) {
      const keytar = loadKeytarImpl();
      if (keytar) {
        try {
          const credential = await keytar.getPassword(service, key);
          return { available: credential !== null, code: credential !== null ? 'CREDENTIAL_AVAILABLE' : 'CREDENTIAL_MISSING', backend: 'keytar' };
        } catch { /* fall through */ }
      }
      if (!allowSecretTool) return viaFallback('check', [service, key], { available: false, code: 'KEYRING_UNAVAILABLE' });
      const result = await runCredentialTool('secret-tool', ['lookup', 'service', service, 'account', key], { spawnImpl });
      return result.ok
        ? { available: true, code: 'CREDENTIAL_AVAILABLE', backend: 'secret-tool' }
        : { available: false, code: result.code === 'UNAVAILABLE' ? 'SECRET_TOOL_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_CHECK_TIMEOUT' : 'CREDENTIAL_MISSING' };
    },

    async get(service, key) {
      const keytar = loadKeytarImpl();
      if (keytar) {
        try {
          const password = await keytar.getPassword(service, key);
          return password === null ? { available: false, code: 'CREDENTIAL_MISSING' } : { available: true, password, backend: 'keytar' };
        } catch { /* fall through */ }
      }
      if (!allowSecretTool) return viaFallback('get', [service, key], { available: false, code: 'KEYRING_UNAVAILABLE' });
      const result = await runCredentialTool('secret-tool', ['lookup', 'service', service, 'account', key], { capture: true, spawnImpl });
      if (result.ok) return { available: true, password: result.output.replace(/\r?\n$/, ''), backend: 'secret-tool' };
      return { available: false, code: result.code === 'UNAVAILABLE' ? 'SECRET_TOOL_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_READ_TIMEOUT' : 'CREDENTIAL_MISSING' };
    },

    async store(service, key, password, label = 'EAS RPA credential') {
      if (typeof password !== 'string' || !password.length) return { stored: false, code: 'PASSWORD_REQUIRED' };
      const keytar = loadKeytarImpl();
      if (keytar) {
        try {
          await keytar.setPassword(service, key, password);
          return { stored: true, code: 'CREDENTIAL_STORED', backend: 'keytar' };
        } catch { /* fall through */ }
      }
      if (!allowSecretTool) return viaFallback('store', [service, key, password, label], { stored: false, code: 'KEYRING_UNAVAILABLE' });
      const result = await runCredentialTool('secret-tool', ['store', `--label=${label}`, 'service', service, 'account', key], { input: password, timeoutMs: 15000, spawnImpl });
      return { stored: result.ok, code: result.ok ? 'CREDENTIAL_STORED' : result.code === 'UNAVAILABLE' ? 'SECRET_TOOL_UNAVAILABLE' : result.code === 'TIMEOUT' ? 'CREDENTIAL_STORE_TIMEOUT' : 'CREDENTIAL_STORE_FAILED', backend: 'secret-tool' };
    },

    async delete(service, key) {
      const keytar = loadKeytarImpl();
      if (keytar) {
        try {
          const deleted = await keytar.deletePassword(service, key);
          return { deleted, code: deleted ? 'CREDENTIAL_DELETED' : 'CREDENTIAL_MISSING', backend: 'keytar' };
        } catch { /* fall through */ }
      }
      if (!allowSecretTool) return viaFallback('delete', [service, key], { deleted: false, code: 'KEYRING_UNAVAILABLE' });
      const result = await runCredentialTool('secret-tool', ['clear', 'service', service, 'account', key], { spawnImpl });
      return { deleted: result.ok, code: result.ok ? 'CREDENTIAL_DELETED' : result.code === 'UNAVAILABLE' ? 'SECRET_TOOL_UNAVAILABLE' : 'CREDENTIAL_MISSING', backend: 'secret-tool' };
    }
  });
}

function stopPosixProcess({ pid, child }) {
  try {
    if (child) child.kill('SIGTERM');
    else process.kill(pid, 'SIGTERM');
    return { stopped: true, code: 'STOP_SIGNAL_SENT' };
  } catch {
    return { stopped: false, code: 'PROCESS_STOP_FAILED' };
  }
}


// 进程生命周期端口（S1-03）：Node spawn/execFile 本身跨平台，由适配器统一暴露给核心层，
// 核心业务不得直接 require('child_process')（见 scripts/check-platform-boundary.js）。
function createProcessPort({ spawnImpl = spawn, execFileImpl = execFileAsync } = {}) {
  return {
    spawnProcess(spec, options = {}) {
      return spawnImpl(spec.executable, spec.args || [], {
        cwd: spec.workingDirectory,
        env: options.environment || process.env,
        shell: false,
        detached: false,
        stdio: options.stdio || ['ignore', 'ignore', 'pipe'],
        windowsHide: Boolean(options.windowsHide)
      });
    },
    async runTool(executable, args, options = {}) {
      return execFileImpl(executable, args || [], {
        timeout: options.timeoutMs || 15000,
        maxBuffer: options.maxBuffer || 64 * 1024,
        windowsHide: Boolean(options.windowsHide),
        env: options.environment || process.env
      });
    },
    isProcessAlive(pid) {
      try { process.kill(Number(pid), 0); return true; } catch { return false; }
    },
    // 进程身份（S2-04）默认实现：仅确认存活，启动时间/命令指纹由具体适配器补充。
    processIdentity(pid) {
      return this.isProcessAlive(pid) ? { pid: Number(pid), startedAt: null, command: null } : null;
    }
  };
}

// Linux：从 /proc/<pid>/stat 第 22 字段（starttime，自开机起的时钟滴答）与 /proc/<pid>/cmdline 取身份。
// 滴答频率按 procps 惯例取 100；身份比对只需同一次开机内稳定，不依赖精确墙钟。
function procIdentity(pid, { readFileSync = fs.readFileSync } = {}) {
  const numeric = Number(pid);
  if (!Number.isInteger(numeric) || numeric <= 0) return null;
  try {
    // comm 字段可能含空格与括号，以最后一个 ')' 为界切分，再从 state 字段起计数。
    const stat = readFileSync(`/proc/${numeric}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const startTicks = Number(fields[19]); // fields[0] = state(第 3 字段) → starttime(第 22 字段) = 索引 19
    if (!Number.isFinite(startTicks)) return null;
    let command = '';
    try { command = readFileSync(`/proc/${numeric}/cmdline`).toString('utf8').replace(/\0/g, ' ').trim(); } catch { command = ''; }
    let startedAt = null;
    try {
      const boot = readFileSync('/proc/stat', 'utf8').match(/^btime\s+(\d+)/m);
      if (boot) startedAt = Math.round(Number(boot[1]) * 1000 + startTicks * 10);
    } catch { /* /proc/stat 不可读时仅返回 startTicks */ }
    return { pid: numeric, startedAt, startTicks, command };
  } catch {
    return null;
  }
}

module.exports = { collectDescendants, createKeyringCredentialStore, runCredentialTool, stopPosixProcess, createProcessPort, procIdentity };
