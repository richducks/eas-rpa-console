const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_CONFIG } = require('../src/core/config');
const model = require('../src/core/status-model');
const { LoginStateMachine, LOGIN_STAGES, STAGE_DETAILS, NEXT, PHASES, STAGE_BUDGETS, stageBudgetMs } = require('../src/core/login-state-machine');

function createMachine(overrides = {}) {
  const events = [];
  let clock = 1_000_000;
  const machine = new LoginStateMachine({
    runId: 'run-1', attempt: 2, maxAttempts: 3, now: () => clock,
    onEvent: (stage, status, extra) => { const payload = { stage, status, ...extra }; events.push(payload); return payload; },
    ...overrides
  });
  return { machine, events, tick: ms => { clock += ms; } };
}

const HAPPY_PATH = ['VALIDATE_CONFIG', 'VALIDATE_CREDENTIAL', 'DISCOVER_ENV', 'RESOLVE_CLIENT', 'START_CLIENT', 'WAIT_PROCESS', 'WAIT_LOGIN_WINDOW', 'PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER', 'SET_USERNAME', 'SET_PASSWORD', 'SUBMIT_LOGIN', 'VERIFY_LOGIN'];

test('阶段定义覆盖路线图环节，且与 status-model 的流水线阶段一一对应', () => {
  // VALIDATE_CREDENTIAL / DISCOVER_ENV 同时用于批量发现与登录流水线（kind=both），其余为登录专属（kind=run）。
  const runStages = Object.entries(model.STAGES).filter(([, kind]) => ['run', 'both'].includes(kind)).map(([name]) => name);
  assert.deepEqual([...LOGIN_STAGES].sort(), runStages.sort());
  const phases = new Set(LOGIN_STAGES.map(stage => STAGE_DETAILS[stage].phase));
  assert.deepEqual([...phases].sort(), ['fill', 'launch', 'prepare', 'recognize', 'submit', 'verify']);
  for (const stage of LOGIN_STAGES) assert.ok(Object.values(PHASES).includes(STAGE_DETAILS[stage].phase), `${stage} 缺少分组`);
  assert.deepEqual(STAGE_DETAILS.WAIT_LOGIN_WINDOW.phase, PHASES.LAUNCH);
  assert.deepEqual(STAGE_DETAILS.PROBE_LOGIN_CONTROLS.phase, PHASES.RECOGNIZE);
  assert.deepEqual(STAGE_DETAILS.SUBMIT_LOGIN.phase, PHASES.SUBMIT);
  assert.deepEqual(STAGE_DETAILS.VERIFY_LOGIN.phase, PHASES.VERIFY);
  assert.equal(Object.isFrozen(LOGIN_STAGES) && Object.isFrozen(NEXT), true);
});

test('主路径逐段可走通：每次进入发送 RUNNING 并带分组与尝试上下文，上一阶段收束为 COMPLETE', () => {
  const { machine, events, tick } = createMachine();
  for (const stage of HAPPY_PATH) {
    tick(10);
    const payload = machine.enter(stage, stage === 'WAIT_LOGIN_WINDOW' ? { pid: 42 } : {}, DEFAULT_CONFIG);
    assert.equal(payload.stage, stage);
    assert.equal(payload.status, 'RUNNING');
    assert.equal(payload.attempt, 2);
    assert.equal(payload.maxAttempts, 3);
    assert.equal(typeof payload.phase, 'string');
  }
  assert.equal(events.length, HAPPY_PATH.length);
  assert.equal(events.find(event => event.stage === 'WAIT_LOGIN_WINDOW').pid, 42);
  assert.equal(machine.state, 'VERIFY_LOGIN');
  assert.deepEqual(machine.journal.map(entry => entry.status), [...HAPPY_PATH.slice(0, -1).map(() => 'COMPLETE'), 'RUNNING']);
  assert.equal(machine.journal[0].durationMs, 10);
  assert.equal(machine.terminal, false);
  const done = machine.succeed({ message: 'ok' });
  assert.equal(done.status, 'SUCCESS');
  assert.equal(done.stage, 'SUCCESS');
  assert.equal(machine.terminal, true);
  assert.equal(machine.journal.at(-1).status, 'COMPLETE');
  assert.equal(machine.snapshot().status, 'SUCCESS');
  assert.equal(machine.snapshot().stages.length, HAPPY_PATH.length);
});

test('可选阶段可按能力跳过：隐藏窗口与控件探针仅在平台/环境支持时进入', () => {
  assert.deepEqual([...NEXT.WAIT_LOGIN_WINDOW], ['CONCEAL_LOGIN_WINDOW', 'PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER']);
  assert.deepEqual([...NEXT.CONCEAL_LOGIN_WINDOW], ['PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER']);
  assert.equal(NEXT.SELECT_DATACENTER.includes('PROBE_LOGIN_CONTROLS'), false, '控件探针必须在填表前');
  const { machine } = createMachine();
  for (const stage of ['VALIDATE_CONFIG', 'VALIDATE_CREDENTIAL', 'DISCOVER_ENV', 'RESOLVE_CLIENT', 'START_CLIENT', 'WAIT_PROCESS', 'WAIT_LOGIN_WINDOW', 'CONCEAL_LOGIN_WINDOW', 'SELECT_DATACENTER', 'SET_USERNAME', 'SET_PASSWORD', 'SUBMIT_LOGIN', 'VERIFY_LOGIN']) machine.enter(stage);
  assert.equal(machine.succeed().status, 'SUCCESS');
});

test('即时阶段只产生一条 COMPLETE 事件并记录零时长', () => {
  const { machine, events } = createMachine();
  for (const stage of LOGIN_STAGES.slice(0, 7)) machine.enter(stage);
  const payload = machine.record('PROBE_LOGIN_CONTROLS', { backend: 'atspi-readonly', accessibility: { ready: true } });
  assert.equal(payload.status, 'COMPLETE');
  assert.equal(payload.accessibility.ready, true);
  assert.deepEqual(events.map(event => event.stage + ':' + event.status).slice(-2), ['WAIT_LOGIN_WINDOW:RUNNING', 'PROBE_LOGIN_CONTROLS:COMPLETE'], '长运行阶段不单独发 COMPLETE 事件，由下一次进入在时间线中收束');
  const entry = machine.journal.at(-1);
  assert.equal(entry.status, 'COMPLETE');
  assert.equal(entry.durationMs, 0);
  assert.notEqual(entry.startedAt, undefined);
});

test('跳阶段、乱序或进入非流水线阶段都被拒绝，并登记为 INVALID_STATE_TRANSITION', () => {
  const { machine } = createMachine();
  assert.throws(() => machine.enter('START_CLIENT'), error => error.code === 'INVALID_STATE_TRANSITION' && error.details.from === 'IDLE' && error.details.to === 'START_CLIENT');
  assert.throws(() => machine.enter('DISCOVER_DATACENTERS'), error => error.code === 'INVALID_STATE_TRANSITION');
  assert.throws(() => machine.enter('SUCCESS'), error => error.code === 'INVALID_STATE_TRANSITION');
  machine.enter('VALIDATE_CONFIG');
  assert.throws(() => machine.enter('DISCOVER_ENV'), error => error.code === 'INVALID_STATE_TRANSITION' && error.details.from === 'VALIDATE_CONFIG');
  assert.throws(() => machine.record('SELECT_DATACENTER'), error => error.code === 'INVALID_STATE_TRANSITION');
  assert.equal(machine.journal.length, 1, '被拒绝的进入不得留下记录');
});

test('成功只能来自验证阶段；失败与停止可来自任意阶段；终态确定后不可再变', () => {
  const { machine } = createMachine();
  machine.enter('VALIDATE_CONFIG');
  assert.throws(() => machine.succeed(), error => error.code === 'INVALID_STATE_TRANSITION');
  const failed = machine.fail('CONFIG_INVALID', '配置无效', { pid: 7 });
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.stage, 'FAILED');
  assert.equal(failed.errorCode, 'CONFIG_INVALID');
  assert.equal(failed.pid, 7);
  assert.equal(machine.journal.at(-1).status, 'FAILED');
  assert.throws(() => machine.enter('VALIDATE_CREDENTIAL'), error => error.code === 'INVALID_STATE_TRANSITION' && error.details.from === 'FAILED');
  assert.throws(() => machine.stop(), error => error.code === 'INVALID_STATE_TRANSITION');
  assert.throws(() => machine.fail('UNEXPECTED_ERROR', 'x'), error => error.code === 'INVALID_STATE_TRANSITION');

  const { machine: stopped } = createMachine();
  stopped.enter('VALIDATE_CONFIG');
  stopped.enter('VALIDATE_CREDENTIAL');
  const stoppedPayload = stopped.stop({ errorCode: 'TASK_CANCELLED', message: '任务已停止' });
  assert.equal(stoppedPayload.status, 'STOPPED');
  assert.equal(stopped.journal.at(-1).status, 'STOPPED');
  assert.equal(stopped.journal.at(-1).stage, 'VALIDATE_CREDENTIAL');
  assert.equal(stopped.journal[0].status, 'COMPLETE');
  assert.equal(stopped.terminal, true);
});

test('取消：控制器置位后，下一次进入任何阶段都抛出 TASK_CANCELLED 且不发送事件', () => {
  let cancelled = false;
  const { machine, events } = createMachine({ isCancelled: () => cancelled });
  machine.enter('VALIDATE_CONFIG');
  cancelled = true;
  assert.throws(() => machine.enter('VALIDATE_CREDENTIAL'), error => error.code === 'TASK_CANCELLED');
  assert.throws(() => machine.record('PROBE_LOGIN_CONTROLS'), error => error.code === 'TASK_CANCELLED');
  assert.equal(events.length, 1);
  assert.throws(() => machine.throwIfCancelled(), error => error.code === 'TASK_CANCELLED');
});

test('截止时间：配置驱动与固定预算都从进入时刻起算，填表四步共用一个起点', () => {
  const config = structuredClone(DEFAULT_CONFIG);
  config.global.startup_timeout_seconds = 120;
  config.global.login_timeout_seconds = 60;
  assert.equal(stageBudgetMs('WAIT_LOGIN_WINDOW', config), 120000);
  assert.equal(stageBudgetMs('VERIFY_LOGIN', config), 60000);
  assert.equal(stageBudgetMs('WAIT_PROCESS', config), 18000);
  assert.equal(stageBudgetMs('VALIDATE_CONFIG', config), null);
  const { machine, tick } = createMachine();
  for (const stage of ['VALIDATE_CONFIG', 'VALIDATE_CREDENTIAL', 'DISCOVER_ENV', 'RESOLVE_CLIENT', 'START_CLIENT', 'WAIT_PROCESS', 'WAIT_LOGIN_WINDOW', 'SELECT_DATACENTER']) machine.enter(stage, {}, config);
  const fillStart = machine.journal.at(-1).startedAt;
  tick(5000);
  machine.enter('SET_USERNAME', {}, config);
  machine.enter('SET_PASSWORD', {}, config);
  machine.enter('SUBMIT_LOGIN', {}, config);
  const byName = Object.fromEntries(machine.journal.map(entry => [entry.stage, entry]));
  assert.equal(byName.VALIDATE_CONFIG.deadlineAt, null);
  assert.equal(byName.WAIT_LOGIN_WINDOW.deadlineAt, byName.WAIT_LOGIN_WINDOW.startedAt + 120000);
  for (const stage of ['SELECT_DATACENTER', 'SET_USERNAME', 'SET_PASSWORD', 'SUBMIT_LOGIN']) assert.equal(byName[stage].deadlineAt, fillStart + 120000, `${stage} 应共用填表起点`);
  machine.enter('VERIFY_LOGIN', {}, config);
  byName.VERIFY_LOGIN = machine.journal.at(-1);
  assert.equal(byName.VERIFY_LOGIN.deadlineAt, byName.VERIFY_LOGIN.startedAt + 60000, '验证阶段有独立起点');
  assert.equal(machine.remainingMs('VERIFY_LOGIN'), 60000);
  tick(15000);
  assert.equal(machine.remainingMs('VERIFY_LOGIN'), 45000);
  machine.succeed();
  assert.equal(machine.remainingMs('VERIFY_LOGIN'), null, '终态后无剩余时间');
});

test('runner 由状态机驱动：runner 源码不再手写阶段字面量事件，且所有 enter/record 的阶段都在定义内', () => {
  const runner = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'runner.js'), 'utf8');
  assert.match(runner, /new LoginStateMachine\(/);
  const used = [...runner.matchAll(/machine\.(?:enter|record)\('([A-Z_]+)'/g)].map(match => match[1]);
  assert.ok(used.length >= 13);
  for (const stage of used) assert.ok(LOGIN_STAGES.includes(stage), `runner 使用了未定义的阶段 ${stage}`);
  // 阶段终态事件只能由状态机产生（succeed/fail/stop）；runner 仅保留一处状态机拒绝收束时的兜底 FAILED 事件。
  const direct = [...runner.matchAll(/this\.event\(runId, currentAccountId, '([A-Z_]+)', '([A-Z_]+)'/g)].map(match => match[1]);
  assert.deepEqual(direct, ['FAILED']);
  assert.match(runner, /状态机拒绝收束[\s\S]*cause: error\.code/);
  assert.ok(STAGE_BUDGETS.WAIT_LOGIN_WINDOW && STAGE_BUDGETS.VERIFY_LOGIN);
});
