const { currentPlatform } = require('../platform');
const { buildChildEnvironment } = require('./launch-environment');

const RELEASED_HISTORY_LIMIT = 50;

// 进程记录字段：
//   pid / accountId / runId / startedAt（登记时间）/ source（spawn=本进程 spawn 的子进程；descendant=从进程树登记的 pid）
//   processStartedAt / startTicks / command —— 身份：OS 启动时间 + 命令行指纹，尽力获取
//   exited / exitCode / signal / stderr —— 子进程句柄回传
//   stopRequestedAt / stopResult —— 发出停止信号 ≠ 已退出，确认退出前记录不释放
//   releasedAt / releaseReason —— reconcile 确认退出后移入 released 历史（有界）
class ProcessManager {
  constructor(platform = currentPlatform) {
    this.owned = new Map();
    this.released = [];
    this.platform = platform;
  }

  captureIdentity(pid) {
    if (typeof this.platform.processIdentity !== 'function') return null;
    try { return this.platform.processIdentity(pid); } catch { return null; }
  }

  createRecord(pid, context = {}, extra = {}) {
    const identity = this.captureIdentity(pid) || {};
    return {
      pid: Number(pid), accountId: context.accountId ?? null, runId: context.runId ?? null, startedAt: Date.now(),
      source: extra.source, child: extra.child || null,
      processStartedAt: identity.startedAt ?? null, startTicks: identity.startTicks ?? null,
      command: context.command || extra.command || identity.command || null,
      stderr: '', exited: false, exitCode: null, signal: null, stopRequestedAt: null, stopResult: null, releasedAt: null, releaseReason: null
    };
  }

  launch(spec, context = {}) {
    this.reconcile();
    // EAS 子进程只继承白名单环境变量（含 spec.environment 显式声明），不携带主进程的无关秘密。
    const environment = buildChildEnvironment({ platform: this.platform, parentEnv: process.env, extra: spec.environment });
    const child = this.platform.spawnProcess(spec, { stdio: ['ignore', 'ignore', 'pipe'], environment });
    const record = this.createRecord(child.pid, context, { source: 'spawn', child, command: [spec.executable, ...(spec.args || [])].join(' ') });
    this.owned.set(child.pid, record);
    child.stderr.on('data', chunk => { record.stderr = `${record.stderr}${chunk.toString('utf8')}`.slice(-4096); });
    child.once('exit', (code, signal) => { record.exited = true; record.exitCode = code; record.signal = signal; });
    return record;
  }

  registerOwnedPid(pid, context = {}) {
    this.reconcile();
    const record = this.createRecord(pid, context, { source: 'descendant' });
    this.owned.set(record.pid, record);
    return record;
  }

  isOwned(pid, runId) {
    const record = this.owned.get(Number(pid));
    return Boolean(record && record.runId === runId);
  }

  isAlive(pid) {
    const record = this.owned.get(Number(pid));
    if (!record || record.exited) return false;
    return this.platform.isProcessAlive(record.pid);
  }

  async waitUntilAlive(record, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      // Windows 实机验证发现：client.bat 经 cmd.exe 启动 javaw 后 cmd 自身很快退出。
      // 启动器退出不算失败——只要它派生出的客户端进程仍存活即视为启动成功。
      if (record.exited) {
        if (this.hasAliveDescendant(record.pid)) return true;
        throw Object.assign(new Error('客户端进程提前退出'), { code: 'PROCESS_EXITED', details: { exitCode: record.exitCode, signal: record.signal, stderr: record.stderr } });
      }
      if (this.isAlive(record.pid)) return true;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Object.assign(new Error('等待客户端进程存活超时'), { code: 'PROCESS_START_TIMEOUT' });
  }

  hasAliveDescendant(rootPid) {
    if (typeof this.platform.descendants !== 'function') return false;
    const rows = this.platform.descendants(rootPid);
    return rows.some(row => typeof this.platform.isProcessAlive === 'function' ? this.platform.isProcessAlive(row.pid) : true);
  }

  // 停止前复核身份。返回 'ok' | 'exited' | 'mismatch'。
  // 子进程（spawn）有句柄在手，只比对启动时间；进程树登记的 pid 同时比对命令行指纹，防止 PID 被复用后误杀。
  verifyIdentity(record) {
    if (record.exited) return 'exited';
    const identity = this.captureIdentity(record.pid);
    if (!identity) {
      if (typeof this.platform.isProcessAlive !== 'function') return 'ok';
      return this.platform.isProcessAlive(record.pid) ? 'ok' : 'exited';
    }
    if (record.startTicks !== null && identity.startTicks != null && record.startTicks !== identity.startTicks) return 'mismatch';
    if (record.processStartedAt !== null && identity.startedAt != null && record.processStartedAt !== identity.startedAt) return 'mismatch';
    if (record.source === 'descendant' && record.command && identity.command && normalizeCommand(record.command) !== normalizeCommand(identity.command)) return 'mismatch';
    return 'ok';
  }

  stopOwned(pid, runId) {
    const record = this.owned.get(Number(pid));
    if (!record || record.runId !== runId) return { stopped: false, code: 'PROCESS_NOT_OWNED' };
    if (record.exited) { this.release(record, 'exit-event'); return { stopped: true, code: 'PROCESS_ALREADY_EXITED' }; }
    const verdict = this.verifyIdentity(record);
    if (verdict === 'mismatch') {
      // 该 pid 已属于别的进程：绝不下手，同时它也不再是我们的记录。
      this.release(record, 'identity-mismatch');
      return { stopped: false, code: 'PROCESS_IDENTITY_MISMATCH' };
    }
    if (verdict === 'exited') {
      this.release(record, 'alive-probe');
      return { stopped: true, code: 'PROCESS_ALREADY_EXITED' };
    }
    const result = this.platform.stopProcess({ pid: record.pid, child: record.child });
    if (result?.stopped) { record.stopRequestedAt = Date.now(); record.stopResult = result; }
    return result;
  }

  // 按 runId 停止；发出信号后记录保留为 pending，直到 reconcile 确认退出。
  stopRun(runId) {
    const records = [...this.owned.values()]
      .filter(record => record.runId === runId)
      .sort((a, b) => b.startedAt - a.startedAt);
    if (!records.length) return { stopped: false, code: 'RUN_NOT_OWNED', count: 0, pending: 0, results: [] };
    const results = records.map(record => this.stopOwned(record.pid, runId));
    const count = results.filter(result => result.stopped).length;
    return { stopped: count > 0, code: count ? 'RUN_PROCESSES_STOP_REQUESTED' : 'PROCESS_STOP_FAILED', count, pending: this.pendingRecords().length, results };
  }

  // 只释放已确认退出（子进程 exit 事件或存活探测为否）的记录；仍在运行的一律保留。
  reconcile() {
    const released = [];
    for (const record of [...this.owned.values()]) {
      const confirmed = record.exited || (typeof this.platform.isProcessAlive === 'function' && !this.platform.isProcessAlive(record.pid));
      if (!confirmed) continue;
      this.release(record, record.exited ? 'exit-event' : 'alive-probe');
      released.push(record.pid);
    }
    return { released, pending: this.pendingRecords().length };
  }

  release(record, reason) {
    this.owned.delete(record.pid);
    record.releasedAt = Date.now();
    record.releaseReason = reason;
    record.child = null;
    this.released.push(record);
    if (this.released.length > RELEASED_HISTORY_LIMIT) this.released.splice(0, this.released.length - RELEASED_HISTORY_LIMIT);
  }

  pendingRecords() {
    return [...this.owned.values()].filter(record => record.stopRequestedAt !== null && !record.exited);
  }

  // 对外只暴露未解决进程的身份摘要，不含环境变量等敏感内容。
  pending() {
    return this.pendingRecords().map(record => ({ pid: record.pid, runId: record.runId, accountId: record.accountId, stopRequestedAt: record.stopRequestedAt, command: record.command }));
  }

  descendants(rootPid) {
    return this.platform.descendants(rootPid);
  }

  async waitForDescendant(rootPid, predicate, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = this.descendants(rootPid).find(predicate);
      if (match) return match;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw Object.assign(new Error('等待 EAS Java 子进程超时'), { code: 'EAS_JAVA_PROCESS_TIMEOUT' });
  }
}

function normalizeCommand(command) {
  return String(command).replace(/\s+/g, ' ').trim();
}

module.exports = { ProcessManager, normalizeCommand };
