const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const model = require('../src/core/status-model');

const SRC = path.join(__dirname, '..', 'src');

function sourceFiles(dir = SRC, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, acc);
    else if (entry.name.endsWith('.js')) acc.push(full);
  }
  return acc;
}

function literals(files, regex, group = 1) {
  const found = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(regex)) {
      const relative = path.relative(SRC, file);
      found.set(match[group], [...(found.get(match[group]) || []), relative]);
    }
  }
  return found;
}

test('src 中出现的全部 code / errorCode 字面量与 failure(msg, CODE) 二参调用都已登记', () => {
  const files = sourceFiles().filter(file => !file.endsWith('status-model.js'));
  const found = literals(files, /\b(?:code|errorCode)\s*:\s*'([A-Z][A-Z0-9_]+)'/g);
  const twoArg = literals(files, /\(\s*['"`][^'"`]*['"`]\s*,\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\)/g);
  for (const [code, where] of twoArg) found.set(code, [...(found.get(code) || []), ...where]);
  const unknown = [...found.keys()].filter(code => !model.isKnownCode(code));
  assert.deepEqual(unknown, [], `未登记的结果码：${unknown.map(code => `${code}@${found.get(code).join(',')}`).join('; ')}`);
  // Agent 回写码的瞬态/永久分类由 tests/agent-protocol.test.js 对照 Java 源码与 TRANSIENT_FORM_ERRORS 强制；此处只约束归类。
  for (const code of model.AGENT_ERROR_CODES) assert.equal(model.CODES[code].category, 'automation', `${code} 为 Agent 回写码，须归类为 automation`);
});

test('错误码分类合法且可重试集合与 RunCoordinator 一致', () => {
  for (const entry of Object.values(model.CODES)) assert.ok(model.CODE_CATEGORIES.includes(entry.category), `${entry.code} 分类非法`);
  assert.deepEqual([...model.RETRYABLE_ERROR_CODES].sort(), ['DATACENTER_NOT_FOUND', 'COMBO_NOT_FOUND', 'EAS_JAVA_PROCESS_TIMEOUT', 'LOGIN_AGENT_ATTACH_FAILED', 'LOGIN_AUTOMATION_FAILED', 'LOGIN_BUTTON_NOT_FOUND', 'LOGIN_VERIFY_TIMEOUT', 'LOGIN_WINDOW_TIMEOUT', 'PASSWORD_FIELD_NOT_FOUND', 'PROCESS_EXITED', 'PROCESS_START_TIMEOUT', 'USERNAME_FIELD_NOT_FOUND'].sort());
  assert.equal(model.isRetryableCode('PROCESS_EXITED'), true);
  assert.equal(model.isRetryableCode('ACCOUNT_NOT_FOUND'), false);
  assert.equal(model.isRetryableCode('NOT_A_CODE'), false);
  assert.deepEqual(model.codeEntry('NOT_A_CODE'), { code: 'NOT_A_CODE', category: 'internal', unknown: true });
  assert.equal(model.codeEntry('TASK_CANCELLED').category, 'cancelled');
});

test('run-coordinator 的可重试码直接取自模型', () => {
  const { RunCoordinator } = require('../src/core/run-coordinator');
  assert.ok(RunCoordinator);
  const source = fs.readFileSync(path.join(SRC, 'core', 'run-coordinator.js'), 'utf8');
  assert.match(source, /RETRYABLE_ERROR_CODES/);
  assert.doesNotMatch(source, /new Set\(\[\s*'PROCESS_EXITED'/);
});

test('终态与阶段状态：runner / run-state / coordinator 使用的终态都在模型内', () => {
  const runner = fs.readFileSync(path.join(SRC, 'core', 'runner.js'), 'utf8');
  const runState = fs.readFileSync(path.join(SRC, 'renderer', 'run-state.js'), 'utf8');
  const coordinator = fs.readFileSync(path.join(SRC, 'core', 'run-coordinator.js'), 'utf8');
  const statuses = new Set([...`${runner}${runState}${coordinator}`.matchAll(/status(?:\([^)]*\))?\s*(?:===|!==|:)\s*'([A-Z]+)'/g)].map(match => match[1]));
  for (const status of statuses) assert.ok(status in model.RUN_STATUS, `未登记的运行状态 ${status}`);
  for (const status of ['SUCCESS', 'FAILED', 'STOPPED', 'PARTIAL']) assert.ok(model.TERMINAL_RUN_STATUSES.includes(status));
  for (const status of Object.values(model.STAGE_STATUS)) assert.ok(typeof status === 'string');
});

test('阶段名：runner 的 event() 阶段、main.js 日志 stage 与渲染层标签键都在模型内', () => {
  const files = sourceFiles().filter(file => !file.endsWith('status-model.js'));
  const stages = literals(files, /\bstage\s*:\s*'([A-Z_]+)'/g);
  for (const stage of stages.keys()) assert.ok(stage in model.STAGES, `未登记的阶段 ${stage}@${stages.get(stage).join(',')}`);
  const runnerStages = literals([path.join(SRC, 'core', 'runner.js')], /this\.event\([^,]+,[^,]+,\s*'([A-Z_]+)'/g);
  for (const stage of runnerStages.keys()) assert.ok(['run', 'both', 'run-terminal'].includes(model.STAGES[stage]), `runner 阶段 ${stage} 未登记为流水线阶段`);
  const runState = fs.readFileSync(path.join(SRC, 'renderer', 'run-state.js'), 'utf8');
  const labelKeys = [...runState.matchAll(/^\s{4}([A-Z_]+): \[/gm)].map(match => match[1]);
  assert.ok(labelKeys.length >= 15);
  for (const key of labelKeys) assert.ok(key in model.STAGES, `渲染层标签 ${key} 不在阶段模型内`);
});

test('页面状态：渲染层 workspace 页签都在模型内', () => {
  const app = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  const pages = [...app.matchAll(/showWorkspacePage\('([a-z]+)'\)/g)].map(match => match[1]);
  for (const page of pages) assert.ok(model.PAGE_STATES.includes(page), `未登记的页面状态 ${page}`);
  assert.deepEqual(model.PAGE_STATES, ['login', 'home', 'apps', 'tasks']);
});

test('模型对象均被冻结，外部无法篡改', () => {
  assert.ok(Object.isFrozen(model.RUN_STATUS) && Object.isFrozen(model.CODES) && Object.isFrozen(model.STAGES));
  model.CODES.TASK_CANCELLED.category = 'x';
  assert.equal(model.CODES.TASK_CANCELLED.category, 'cancelled');
});
