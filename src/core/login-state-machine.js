// 登录状态机（S3-01）：单账号自动登录流水线的阶段、阶段分组、合法迁移、截止时间与取消语义的唯一定义处。
// FoundationRunner 只负责执行各阶段的具体动作；“下一步能去哪、终态一旦确定不可再变、何时算超时”由本模块裁决。
// 阶段名与终态仍以 status-model.js 为唯一登记处（STAGES / RUN_STATUS / STAGE_STATUS），这里只描述它们之间的关系。
const { STAGES } = require('./status-model');

// 阶段分组对应路线图 S3-01 列出的环节：环境检查、客户端解析、启动、进程等待、窗口等待、控件识别、填表、提交、验证。
const PHASES = Object.freeze({
  PREPARE: 'prepare', LAUNCH: 'launch', RECOGNIZE: 'recognize', FILL: 'fill', SUBMIT: 'submit', VERIFY: 'verify', TERMINAL: 'terminal'
});

// 阶段定义。order 即主路径；optional 阶段取决于平台能力或环境探针结果（见 NEXT）。
// instant 阶段在一个动作内完成，只产生一条 COMPLETE 事件（不先发 RUNNING），与既有事件流一致。
const STAGE_DEFINITIONS = Object.freeze([
  { name: 'VALIDATE_CONFIG', phase: PHASES.PREPARE },
  { name: 'VALIDATE_CREDENTIAL', phase: PHASES.PREPARE },
  { name: 'DISCOVER_ENV', phase: PHASES.PREPARE },
  { name: 'RESOLVE_CLIENT', phase: PHASES.PREPARE },
  { name: 'START_CLIENT', phase: PHASES.LAUNCH },
  { name: 'WAIT_PROCESS', phase: PHASES.LAUNCH },
  { name: 'WAIT_LOGIN_WINDOW', phase: PHASES.LAUNCH },
  { name: 'CONCEAL_LOGIN_WINDOW', phase: PHASES.RECOGNIZE, optional: true, instant: true },
  { name: 'PROBE_LOGIN_CONTROLS', phase: PHASES.RECOGNIZE, optional: true, instant: true },
  { name: 'SELECT_DATACENTER', phase: PHASES.FILL },
  { name: 'SET_USERNAME', phase: PHASES.FILL },
  { name: 'SET_PASSWORD', phase: PHASES.FILL },
  { name: 'SUBMIT_LOGIN', phase: PHASES.SUBMIT },
  { name: 'VERIFY_LOGIN', phase: PHASES.VERIFY }
].map(Object.freeze));

const LOGIN_STAGES = Object.freeze(STAGE_DEFINITIONS.map(stage => stage.name));
const STAGE_DETAILS = Object.freeze(Object.fromEntries(STAGE_DEFINITIONS.map(stage => [stage.name, stage])));

// 合法迁移：每个阶段之后允许直接进入的阶段。失败与停止可从任意非终态阶段进入（见 terminalFrom）。
// 登录窗口出现后：有隐藏能力的平台先 CONCEAL，再按环境探针结果决定是否 PROBE，否则直接填表。
const NEXT = Object.freeze(Object.fromEntries(Object.entries({
  VALIDATE_CONFIG: ['VALIDATE_CREDENTIAL'],
  VALIDATE_CREDENTIAL: ['DISCOVER_ENV'],
  DISCOVER_ENV: ['RESOLVE_CLIENT'],
  RESOLVE_CLIENT: ['START_CLIENT'],
  START_CLIENT: ['WAIT_PROCESS'],
  WAIT_PROCESS: ['WAIT_LOGIN_WINDOW'],
  WAIT_LOGIN_WINDOW: ['CONCEAL_LOGIN_WINDOW', 'PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER'],
  CONCEAL_LOGIN_WINDOW: ['PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER'],
  PROBE_LOGIN_CONTROLS: ['SELECT_DATACENTER'],
  SELECT_DATACENTER: ['SET_USERNAME'],
  SET_USERNAME: ['SET_PASSWORD'],
  SET_PASSWORD: ['SUBMIT_LOGIN'],
  SUBMIT_LOGIN: ['VERIFY_LOGIN'],
  VERIFY_LOGIN: ['SUCCESS']
}).map(([stage, next]) => [stage, Object.freeze(next)])));

// 成功只能来自验证阶段；失败与停止可来自任意流水线阶段。
const SUCCESS_FROM = Object.freeze(['VERIFY_LOGIN']);
const TERMINAL_STATUSES = Object.freeze(['SUCCESS', 'FAILED', 'STOPPED']);

// 每个阶段的截止时间预算（毫秒）。函数从 config 计算，数字为固定预算，null 表示该阶段由自身动作保证即时返回。
// deadlineGroup 表示多个阶段共用一个截止时间：以组内第一个阶段的进入时刻为起点（填表四步在 Swing Agent 内共用一个截止时间）。
const PROCESS_BUDGET_MS = 3000 + 15000; // runner：等待启动进程存活 3s + 等待 EAS Java 子进程出现 15s
const STAGE_BUDGETS = Object.freeze({
  WAIT_PROCESS: Object.freeze({ ms: () => PROCESS_BUDGET_MS }),
  WAIT_LOGIN_WINDOW: Object.freeze({ ms: global => (global.startup_timeout_seconds || 0) * 1000 }),
  SELECT_DATACENTER: Object.freeze({ deadlineGroup: 'FORM_FILL', ms: global => (global.startup_timeout_seconds || 0) * 1000 }),
  SET_USERNAME: Object.freeze({ deadlineGroup: 'FORM_FILL', ms: global => (global.startup_timeout_seconds || 0) * 1000 }),
  SET_PASSWORD: Object.freeze({ deadlineGroup: 'FORM_FILL', ms: global => (global.startup_timeout_seconds || 0) * 1000 }),
  SUBMIT_LOGIN: Object.freeze({ deadlineGroup: 'FORM_FILL', ms: global => (global.startup_timeout_seconds || 0) * 1000 }),
  VERIFY_LOGIN: Object.freeze({ ms: global => (global.login_timeout_seconds || 0) * 1000 })
});

function stageBudgetMs(stage, config) {
  const budget = STAGE_BUDGETS[stage];
  return budget ? Number(budget.ms(config?.global || {})) || 0 : null;
}

function transitionError(from, to) {
  return Object.assign(new Error(`登录状态机不允许从 ${from} 进入 ${to}`), { code: 'INVALID_STATE_TRANSITION', details: { from, to } });
}

function cancelledError() {
  return Object.assign(new Error('任务已停止'), { code: 'TASK_CANCELLED' });
}

class LoginStateMachine {
  // onEvent(stage, status, extra) 负责对外发送与写日志；isCancelled() 由运行控制器提供（stop() 置位）。
  constructor({ runId, accountId = null, attempt = 1, maxAttempts = 1, now = Date.now, onEvent = () => {}, isCancelled = () => false }) {
    this.runId = runId;
    this.accountId = accountId;
    this.attempt = attempt;
    this.maxAttempts = maxAttempts;
    this.now = now;
    this.onEvent = onEvent;
    this.isCancelled = isCancelled;
    this.state = 'IDLE';
    this.phase = PHASES.PREPARE;
    this.status = 'RUNNING';
    this.journal = [];
    this.groupAnchors = {};
  }

  get terminal() {
    return TERMINAL_STATUSES.includes(this.status);
  }

  snapshot() {
    return {
      runId: this.runId, accountId: this.accountId, attempt: this.attempt, maxAttempts: this.maxAttempts,
      state: this.state, phase: this.phase, status: this.status,
      stages: this.journal.map(entry => ({ ...entry }))
    };
  }

  throwIfCancelled() {
    if (this.isCancelled()) throw cancelledError();
  }

  // 当前阶段的剩余毫秒数；无预算或已终态返回 null。
  remainingMs(stage = this.state) {
    if (this.terminal || !STAGE_BUDGETS[stage]) return null;
    const entry = this.journal.find(item => item.stage === stage);
    return entry && entry.deadlineAt ? Math.max(0, entry.deadlineAt - this.now()) : null;
  }

  // 进入一个长运行阶段：发送 RUNNING 事件并在日志中开一条记录，上一条 RUNNING 记录收束为 COMPLETE。
  // config 只用于计算截止时间，不进入事件负载（配置含账号信息，不下发到渲染层）。
  enter(stage, extra = {}, config = null) {
    this.throwIfCancelled();
    this.assertActive(stage);
    const startedAt = this.now();
    this.closeCurrent('COMPLETE', startedAt);
    const deadlineAt = this.deadlineFor(stage, startedAt, config);
    const entry = { stage, phase: STAGE_DETAILS[stage].phase, status: 'RUNNING', startedAt, endedAt: null, durationMs: null, deadlineAt };
    this.journal.push(entry);
    this.state = stage;
    this.phase = entry.phase;
    return this.emit(stage, 'RUNNING', { phase: entry.phase, deadlineAt, ...extra });
  }

  // 即时阶段：动作已完成，只发送一条 COMPLETE 事件；日志记录一条零时长记录。
  record(stage, extra = {}) {
    this.throwIfCancelled();
    this.assertActive(stage);
    const at = this.now();
    this.closeCurrent('COMPLETE', at);
    const entry = { stage, phase: STAGE_DETAILS[stage].phase, status: 'COMPLETE', startedAt: at, endedAt: at, durationMs: 0, deadlineAt: null };
    this.journal.push(entry);
    this.state = stage;
    this.phase = entry.phase;
    return this.emit(stage, 'COMPLETE', { phase: entry.phase, ...extra });
  }

  succeed(extra = {}) {
    if (!SUCCESS_FROM.includes(this.state)) throw transitionError(this.state, 'SUCCESS');
    this.closeCurrent('COMPLETE', this.now());
    return this.terminate('SUCCESS', extra);
  }

  fail(errorCode, message, extra = {}) {
    if (this.terminal) throw transitionError(this.status, 'FAILED');
    this.closeCurrent('FAILED', this.now());
    return this.terminate('FAILED', { errorCode, message, ...extra });
  }

  stop(extra = {}) {
    if (this.terminal) throw transitionError(this.status, 'STOPPED');
    this.closeCurrent('STOPPED', this.now());
    return this.terminate('STOPPED', extra);
  }

  assertActive(stage) {
    if (this.terminal) throw transitionError(this.status, stage);
    if (!STAGE_DETAILS[stage] || !['run', 'both'].includes(STAGES[stage])) throw transitionError(this.state, stage);
    if (this.state !== 'IDLE' && !NEXT[this.state]?.includes(stage)) throw transitionError(this.state, stage);
    if (this.state === 'IDLE' && stage !== LOGIN_STAGES[0]) throw transitionError(this.state, stage);
  }

  deadlineFor(stage, startedAt, config) {
    const budget = STAGE_BUDGETS[stage];
    if (!budget) return null;
    const anchor = budget.deadlineGroup ? (this.groupAnchors[budget.deadlineGroup] ?? (this.groupAnchors[budget.deadlineGroup] = startedAt)) : startedAt;
    const ms = stageBudgetMs(stage, config);
    return ms > 0 ? anchor + ms : null;
  }

  closeCurrent(status, at) {
    const current = this.journal[this.journal.length - 1];
    if (current && current.status === 'RUNNING') {
      current.status = status;
      current.endedAt = at;
      current.durationMs = at - current.startedAt;
    }
  }

  terminate(status, extra) {
    this.status = status;
    this.state = status;
    this.phase = PHASES.TERMINAL;
    return this.emit(status, status, { stageTimeline: this.snapshot().stages, ...extra });
  }

  emit(stage, status, extra) {
    return this.onEvent(stage, status, { attempt: this.attempt, maxAttempts: this.maxAttempts, ...extra });
  }
}

module.exports = { LoginStateMachine, LOGIN_STAGES, STAGE_DETAILS, NEXT, PHASES, STAGE_BUDGETS, PROCESS_BUDGET_MS, TERMINAL_STATUSES, stageBudgetMs };
