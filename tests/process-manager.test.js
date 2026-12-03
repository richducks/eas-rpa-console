const test = require('node:test');
const assert = require('node:assert/strict');
const { ProcessManager, normalizeCommand } = require('../src/core/process-manager');
const { procIdentity } = require('../src/platform/shared');
const { createLinuxAdapter } = require('../src/platform/linux');

function fakePlatform({ identityFor = () => null, alive = () => true, stopResult = { stopped: true, code: 'STOP_SIGNAL_SENT' } } = {}) {
  const calls = [];
  return {
    calls,
    stopProcess: ({ pid, child }) => { calls.push(['stop', pid, child]); return stopResult; },
    processIdentity: pid => identityFor(pid),
    isProcessAlive: pid => alive(pid),
    descendants: rootPid => { calls.push(['descendants', rootPid]); return [{ pid: 22, ppid: rootPid, command: 'java' }]; }
  };
}

test('进程管理器把平台相关停止与进程树委托给适配器', () => {
  const platform = fakePlatform();
  const manager = new ProcessManager(platform);
  manager.registerOwnedPid(11, { runId: 'run-a', accountId: 'account-a', command: 'java -cp x easrpa.Main' });
  assert.equal(manager.stopOwned(11, 'run-a').stopped, true);
  assert.deepEqual(manager.descendants(11), [{ pid: 22, ppid: 11, command: 'java' }]);
  assert.deepEqual(platform.calls, [['stop', 11, null], ['descendants', 11]]);
});

test('真实子进程：登记时抓取 OS 身份，停止后记录保留到确认退出才释放（只结束自己启动的进程）', async () => {
  if (process.platform !== 'linux') return;
  const manager = new ProcessManager();
  const record = manager.launch({ executable: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], workingDirectory: process.cwd() }, { runId: 'run-a', accountId: 'account-a' });
  try {
    await manager.waitUntilAlive(record, 1000);
    assert.equal(typeof record.startTicks, 'number', 'Linux 应从 /proc 取到 starttime');
    assert.equal(typeof record.processStartedAt, 'number');
    assert.ok(record.command.includes(process.execPath), 'spawn 记录带命令指纹');
    assert.equal(manager.verifyIdentity(record), 'ok');

    assert.equal(manager.stopOwned(record.pid, 'run-b').code, 'PROCESS_NOT_OWNED');
    const result = manager.stopOwned(record.pid, 'run-a');
    assert.equal(result.stopped, true);
    assert.equal(typeof record.stopRequestedAt, 'number');
    assert.equal(manager.isOwned(record.pid, 'run-a'), true, '发出停止信号后记录仍在');
    await new Promise(resolve => record.child.once('exit', resolve));
    assert.equal(record.exited, true);
    assert.equal(manager.pending().length, 0);
    const reconciled = manager.reconcile();
    assert.deepEqual(reconciled, { released: [record.pid], pending: 0 });
    assert.equal(manager.isOwned(record.pid, 'run-a'), false);
    assert.equal(manager.released.at(-1).releaseReason, 'exit-event');
    assert.equal(manager.released.at(-1).child, null, '释放后不再持有句柄');
  } finally {
    // 断言失败也不能留下子进程：只结束本测试自己启动的进程。
    if (!record.exited && record.child) {
      try { record.child.kill('SIGKILL'); } catch { /* 已退出 */ }
      await new Promise(resolve => record.child.once('exit', resolve));
    }
  }
});

test('S2-04 PID 复用：身份不符时拒绝停止且不发信号，记录按 identity-mismatch 释放', () => {
  let ticks = 1000;
  const platform = fakePlatform({ identityFor: pid => (pid === 200 ? { pid, startTicks: ticks, startedAt: 1, command: 'java eas' } : null) });
  const manager = new ProcessManager(platform);
  manager.registerOwnedPid(200, { runId: 'run-a', command: 'java eas' });
  ticks = 2000; // 原 java 进程已退出，同 pid 被新进程复用
  const result = manager.stopOwned(200, 'run-a');
  assert.deepEqual(result, { stopped: false, code: 'PROCESS_IDENTITY_MISMATCH' });
  assert.deepEqual(platform.calls, [], '绝不向身份不符的进程发信号');
  assert.equal(manager.isOwned(200, 'run-a'), false);
  assert.equal(manager.released.at(-1).releaseReason, 'identity-mismatch');
});

test('S2-04 进程树登记的 pid 命令行指纹不符时也拒绝停止', () => {
  let command = '/opt/eas/clientjdk/bin/java -cp eas.jar com.kingdee.eas.Client';
  const platform = fakePlatform({ identityFor: pid => ({ pid, startTicks: 5, startedAt: 1, command }) });
  const manager = new ProcessManager(platform);
  manager.registerOwnedPid(300, { runId: 'run-a', command: '/opt/eas/clientjdk/bin/java  -cp eas.jar   com.kingdee.eas.Client' });
  assert.equal(manager.verifyIdentity(manager.owned.get(300)), 'ok', '空白差异不算指纹变化');
  command = '/usr/bin/java attacker.jar';
  assert.equal(manager.stopOwned(300, 'run-a').code, 'PROCESS_IDENTITY_MISMATCH');
});

test('S2-05 stopRun：停止后记录保留为 pending，确认退出后 reconcile 释放，released 历史有界', () => {
  const alive = new Map([[200, true], [201, true], [300, true]]);
  const platform = fakePlatform({ alive: pid => alive.get(pid) ?? false });
  const manager = new ProcessManager(platform);
  manager.registerOwnedPid(200, { runId: 'run-a', accountId: 'a' });
  manager.registerOwnedPid(201, { runId: 'run-a', accountId: 'a' });
  manager.registerOwnedPid(300, { runId: 'run-b', accountId: 'b' });
  const result = manager.stopRun('run-a');
  assert.equal(result.stopped, true);
  assert.equal(result.count, 2);
  assert.equal(result.pending, 2, '已发信号但未确认退出 → pending');
  assert.equal(manager.isOwned(200, 'run-a'), true, '未确认退出前不释放');
  assert.deepEqual(manager.pending().map(item => item.pid).sort(), [200, 201]);
  assert.equal(manager.pending()[0].command, null, '摘要只含身份字段');

  alive.set(200, false);
  const first = manager.reconcile();
  assert.deepEqual(first, { released: [200], pending: 1 });
  assert.equal(manager.isOwned(200, 'run-a'), false);
  assert.equal(manager.isOwned(201, 'run-a'), true, '仍在运行的绝不释放');
  assert.equal(manager.isOwned(300, 'run-b'), true);
  assert.equal(manager.stopRun('run-zzz').code, 'RUN_NOT_OWNED');

  alive.set(201, false);
  for (let index = 0; index < 60; index += 1) {
    manager.registerOwnedPid(1000 + index, { runId: 'run-c' });
    alive.set(1000 + index, false);
  }
  manager.reconcile();
  assert.ok(manager.released.length <= 50, 'released 历史有界');
});

test('停止失败：记录继续保留但不计入 pending，stopRun 返回 PROCESS_STOP_FAILED', () => {
  const platform = fakePlatform({ stopResult: { stopped: false, code: 'PROCESS_STOP_FAILED' }, alive: () => true });
  const manager = new ProcessManager(platform);
  manager.registerOwnedPid(400, { runId: 'run-a' });
  const result = manager.stopRun('run-a');
  assert.equal(result.code, 'PROCESS_STOP_FAILED');
  assert.equal(result.pending, 0);
  assert.equal(manager.isOwned(400, 'run-a'), true, '停止失败：记录继续保留，绝不丢失未解决进程');
  assert.equal(manager.pending().length, 0);
});

test('Linux /proc 身份：本进程可取到 starttime 与命令行，不存在的 pid 返回 null', () => {
  if (process.platform !== 'linux') return;
  const identity = procIdentity(process.pid);
  assert.equal(identity.pid, process.pid);
  assert.equal(typeof identity.startTicks, 'number');
  assert.ok(identity.startTicks > 0);
  assert.equal(typeof identity.startedAt, 'number');
  assert.ok(Math.abs(identity.startedAt - Date.now()) < 24 * 60 * 60 * 1000, '启动时间应接近当前时间');
  assert.ok(identity.command.length > 0);
  assert.equal(procIdentity(99999999), null);
  assert.equal(procIdentity('abc'), null);
  const adapter = createLinuxAdapter();
  assert.equal(typeof adapter.processIdentity, 'function');
  assert.equal(adapter.processIdentity(process.pid).pid, process.pid);
});

test('normalizeCommand 折叠空白', () => {
  assert.equal(normalizeCommand('  java   -cp  x.jar\n  Main '), 'java -cp x.jar Main');
});
