const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createTimeline() {
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/run-state.js'), 'utf8'), context);
  return context.window.easApp.runState;
}

test('运行时间线把前一阶段收束为 COMPLETE 并保留尝试上下文', () => {
  const timeline = createTimeline();
  timeline.record({ runId: 'run-1', stage: 'VALIDATE_CONFIG', status: 'RUNNING', attempt: 1, maxAttempts: 2, timestamp: '2026-09-30T12:00:00Z' });
  timeline.record({ runId: 'run-1', stage: 'START_CLIENT', status: 'RUNNING', attempt: 1, maxAttempts: 2, timestamp: '2026-09-30T12:00:01Z' });
  const snapshot = timeline.snapshot();
  assert.equal(snapshot.status, 'RUNNING');
  assert.equal(snapshot.attempt, 1);
  assert.equal(snapshot.maxAttempts, 2);
  assert.equal(snapshot.events[0].status, 'COMPLETE');
  assert.equal(snapshot.events[0].label, '检查配置');
  assert.equal(snapshot.events[1].label, '启动 EAS');
  timeline.record({ runId: 'run-1', stage: 'PROBE_LOGIN_CONTROLS', status: 'COMPLETE', attempt: 1, maxAttempts: 2, timestamp: '2026-09-30T12:00:02Z' });
  assert.equal(timeline.snapshot().events[2].label, '检查登录控件');
});

test('运行时间线保留重试历史并以最新 run 作为当前状态', () => {
  const timeline = createTimeline();
  timeline.record({ runId: 'attempt-1', stage: 'FAILED', status: 'FAILED', attempt: 1, maxAttempts: 2, errorCode: 'LOGIN_VERIFY_TIMEOUT', timestamp: '2026-09-30T12:00:00Z' });
  timeline.record({ runId: 'attempt-2', stage: 'VALIDATE_CONFIG', status: 'RUNNING', attempt: 2, maxAttempts: 2, timestamp: '2026-09-30T12:00:01Z' });
  timeline.record({ runId: 'attempt-2', stage: 'SUCCESS', status: 'SUCCESS', attempt: 2, maxAttempts: 2, timestamp: '2026-09-30T12:00:02Z' });
  const snapshot = timeline.snapshot();
  assert.equal(snapshot.currentRunId, 'attempt-2');
  assert.equal(snapshot.status, 'SUCCESS');
  assert.equal(snapshot.recentEvents.length, 3);
  assert.equal(snapshot.recentEvents[0].status, 'FAILED');
  assert.equal(snapshot.recentEvents[2].label, '登录成功');
});
