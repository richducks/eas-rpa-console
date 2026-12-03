// 统一状态与类型模型（S2-12）：运行状态、阶段状态、阶段名、页面状态、结果码/错误码的唯一定义处。
// 约束由 tests/status-model.test.js 强制：src 中出现的 code / stage / 终态字面量必须在本表登记。

// 运行（一次 run 或一次汇总）的生命周期状态。IDLE 仅由渲染层在无运行时使用。
const RUN_STATUS = Object.freeze({ IDLE: 'IDLE', RUNNING: 'RUNNING', SUCCESS: 'SUCCESS', FAILED: 'FAILED', STOPPED: 'STOPPED', PARTIAL: 'PARTIAL' });
const TERMINAL_RUN_STATUSES = Object.freeze(['SUCCESS', 'FAILED', 'STOPPED', 'PARTIAL']);

// 阶段（stage）的状态：日志 RUN_STATE_CHANGED 与 task:event 共用。
const STAGE_STATUS = Object.freeze({ RUNNING: 'RUNNING', COMPLETE: 'COMPLETE', SKIPPED: 'SKIPPED', REJECTED: 'REJECTED', FAILED: 'FAILED', STOPPED: 'STOPPED', PENDING: 'PENDING' });

// 阶段名。kind=run 为自动登录流水线阶段（runner.js）；kind=operation 为配置/诊断/凭据等运维操作（main.js 日志 stage）。
const STAGES = Object.freeze(Object.fromEntries([
  ...['VALIDATE_CONFIG', 'VALIDATE_CREDENTIAL', 'DISCOVER_ENV', 'RESOLVE_CLIENT', 'START_CLIENT', 'WAIT_PROCESS', 'WAIT_LOGIN_WINDOW', 'CONCEAL_LOGIN_WINDOW', 'PROBE_LOGIN_CONTROLS', 'SELECT_DATACENTER', 'SET_USERNAME', 'SET_PASSWORD', 'SUBMIT_LOGIN', 'VERIFY_LOGIN'].map(name => [name, 'run']),
  ...['SUCCESS', 'FAILED', 'STOPPED'].map(name => [name, 'run-terminal']),
  ...['CONFIGURE', 'CONFIGURE_CLIENT', 'DISCOVER_DATACENTERS', 'STORE_CREDENTIAL', 'DELETE_CREDENTIAL', 'REVEAL_CREDENTIAL', 'DIAGNOSTICS', 'IPC', 'STOP'].map(name => [name, 'operation']),
  // 同名阶段既出现在登录流水线也出现在运维日志。
  ...['VALIDATE_CREDENTIAL', 'DISCOVER_ENV'].map(name => [name, 'both'])
]));

// 渲染层页面状态（workspace 页签 + 登录页）。
const PAGE_STATES = Object.freeze(['login', 'home', 'apps', 'tasks']);

// 结果码/错误码。category 用于归类与后续脱敏/提示；retryable=true 的失败允许 RunCoordinator 重试。
// 标记 agent=true 的码由 Java Agent 以 ERROR:<CODE> 回写；tests/agent-protocol.test.js 强制该集合与 Java 源码一致。
// 其中 retryable=true 仅为 Node 侧判为瞬态的表单错误（login-automation.js TRANSIENT_FORM_ERRORS），其余为永久失败。
const CODE_CATEGORIES = Object.freeze(['cancelled', 'run-control', 'configuration', 'credential', 'environment', 'process', 'window', 'automation', 'platform', 'validation', 'internal', 'result']);
const CODE_TABLE = Object.freeze({
  TASK_CANCELLED: ['cancelled'], CANCELLED: ['cancelled'], WEB_MANUAL_CANCELLED: ['cancelled'],
  STOP_REQUESTED: ['run-control'], STOP_SIGNAL_SENT: ['run-control'], OWNED_PROCESSES_STOP_REQUESTED: ['run-control'],
  NO_ACTIVE_RUN: ['run-control'], RUN_NOT_OWNED: ['run-control'], RUN_ALREADY_ACTIVE: ['run-control'],
  ACCOUNT_NOT_FOUND: ['configuration'], CLIENT_DIRECTORY_INVALID: ['configuration'], CLIENT_DIRECTORY_NOT_FOUND: ['configuration'],
  CLIENT_DIRECTORY_REQUIRED: ['configuration'], CLIENT_NOT_FOUND: ['configuration'], CLIENT_NOT_SELECTED: ['configuration'],
  CONFIG_INVALID: ['configuration'], DATACENTER_CONFIG_NOT_FOUND: ['configuration'], DATACENTER_AGENT_MISSING: ['configuration'],
  NO_ENABLED_ACCOUNT: ['configuration'], PERMISSION_STATUS_INVALID: ['configuration'],
  EAS_SETTINGS_BACKUP_INVALID: ['configuration'], EAS_SETTINGS_BACKUP_MISSING: ['configuration'], EAS_SETTINGS_BACKUP_NAME_INVALID: ['configuration'],
  EAS_SETTINGS_CLIENT_DIRECTORY_MISSING: ['configuration'], EAS_SETTINGS_FIELD_MISSING: ['configuration'], EAS_SETTINGS_FILE_MISSING: ['configuration'],
  EAS_SETTINGS_INVALID_BOOLEAN: ['configuration'], EAS_SETTINGS_INVALID_ENDPOINT: ['configuration'], EAS_SETTINGS_INVALID_HEAP: ['configuration'],
  EAS_SETTINGS_INVALID_HEAP_RANGE: ['configuration'], EAS_SETTINGS_PATH_DENIED: ['configuration'], EAS_SETTINGS_READ_FAILED: ['configuration'],
  EAS_SETTINGS_ROLLED_BACK: ['configuration'], EAS_SETTINGS_SAVE_FAILED: ['configuration'],
  SETTINGS_LAUNCHER_UNSUPPORTED: ['configuration'], SETTINGS_NOT_FOUND: ['configuration'], SETTINGS_SCRIPT_MISSING: ['configuration'],
  SETTINGS_SCRIPT_NOT_EXECUTABLE: ['configuration'], SETTINGS_UNSUPPORTED: ['configuration'],
  CREDENTIAL_AVAILABLE: ['credential'], CREDENTIAL_BACKEND_UNAVAILABLE: ['credential'], CREDENTIAL_DELETED: ['credential'],
  CREDENTIAL_DELETE_FAILED: ['credential'], CREDENTIAL_MISSING: ['credential'], CREDENTIAL_READ_FAILED: ['credential'],
  CREDENTIAL_STORED: ['credential'], KEYRING_UNAVAILABLE: ['credential'], PASSWORD_REQUIRED: ['credential'],
  WEB_NOT_PERSISTED: ['credential'],
  KEYCHAIN_UNAVAILABLE: ['credential'], SECRET_TOOL_UNAVAILABLE: ['credential'],
  CREDENTIAL_CHECK_TIMEOUT: ['credential'], CREDENTIAL_READ_TIMEOUT: ['credential'], CREDENTIAL_STORE_TIMEOUT: ['credential'],
  DESKTOP_REQUIRED: ['environment'],
  EAS_JAVA_PROCESS_TIMEOUT: ['process', { retryable: true }], PROCESS_ALREADY_EXITED: ['process'], PROCESS_EXITED: ['process', { retryable: true }],
  PROCESS_EXITED_WHILE_WAITING_WINDOW: ['process'], PROCESS_NOT_OWNED: ['process'], PROCESS_START_TIMEOUT: ['process', { retryable: true }],
  PROCESS_STOP_FAILED: ['process'], TIMEOUT: ['process'], RUN_PROCESSES_STOP_REQUESTED: ['process'], PROCESS_IDENTITY_MISMATCH: ['process'],
  WINDOW_HIDE_NOT_REQUIRED: ['window'], WINDOW_HIDE_UNAVAILABLE: ['window'], WINDOW_HIDE_UNSUPPORTED: ['window'], WINDOW_HIDE_FAILED: ['window'],
  WINDOW_ID_UNAVAILABLE: ['window'], LOGIN_WINDOW_TIMEOUT: ['window', { retryable: true }],
  LOGIN_REJECTED: ['automation', { agent: true }], LOGIN_VERIFY_TIMEOUT: ['automation', { retryable: true }], DISCOVERY_FAILED: ['automation'],
  LOGIN_AUTOMATION_FAILED: ['automation', { retryable: true }], LOGIN_AGENT_ATTACH_FAILED: ['automation', { retryable: true }],
  DATACENTER_NOT_FOUND: ['automation', { retryable: true, agent: true }], COMBO_NOT_FOUND: ['automation', { retryable: true, agent: true }],
  USERNAME_FIELD_NOT_FOUND: ['automation', { retryable: true, agent: true }], PASSWORD_FIELD_NOT_FOUND: ['automation', { retryable: true, agent: true }],
  LOGIN_BUTTON_NOT_FOUND: ['automation', { retryable: true, agent: true }],
  // 以下三个为 Agent 回写的永久失败码（账号/密码错误、回读校验不一致），不允许 RunCoordinator 重试。
  DATACENTER_VERIFY_FAILED: ['automation', { agent: true }], USERNAME_VERIFY_FAILED: ['automation', { agent: true }],
  CAPABILITY_LEVEL_INVALID: ['platform'], PLATFORM_PORT_CONTRACT_VIOLATION: ['platform'],
  IPC_UNTRUSTED_SENDER: ['validation'], IPC_INVALID_ARGS: ['validation'], IPC_UNKNOWN_CHANNEL: ['validation'],
  // 登录状态机收到非法迁移（跳阶段、终态后再进入）：属于程序缺陷，不是可重试的运行故障。
  INVALID_STATE_TRANSITION: ['internal'],
  UNEXPECTED_ERROR: ['internal'],
  OPERATION_COMPLETED: ['result'],
  // automation backend 契约（backend-contract.js）的操作级错误码；其 retryable 为单次操作语义，不参与 RunCoordinator 的运行级重试。
  BACKEND_UNAVAILABLE: ['automation'], TARGET_LOST: ['automation'], PERMISSION_DENIED: ['automation'], OPERATION_FAILED: ['automation']
});

const CODES = Object.freeze(Object.fromEntries(Object.entries(CODE_TABLE).map(([code, [category, flags = {}]]) => [code, Object.freeze({ code, category, ...flags })])));
const RETRYABLE_ERROR_CODES = Object.freeze(Object.values(CODES).filter(entry => entry.retryable).map(entry => entry.code));
const AGENT_ERROR_CODES = Object.freeze(Object.values(CODES).filter(entry => entry.agent).map(entry => entry.code));

function isKnownCode(code) { return Object.prototype.hasOwnProperty.call(CODES, code); }
function codeEntry(code) { return isKnownCode(code) ? CODES[code] : { code: String(code), category: 'internal', unknown: true }; }
function isRetryableCode(code) { return Boolean(CODES[code]?.retryable); }

module.exports = { RUN_STATUS, TERMINAL_RUN_STATUSES, STAGE_STATUS, STAGES, PAGE_STATES, CODE_CATEGORIES, CODES, RETRYABLE_ERROR_CODES, AGENT_ERROR_CODES, isKnownCode, codeEntry, isRetryableCode };
