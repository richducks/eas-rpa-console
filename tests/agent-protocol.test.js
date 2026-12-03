const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PROTOCOL_VERSION, INLINE_PAYLOAD_PREFIX, KEY_ENVIRONMENT_VARIABLE } = require('../src/automation/control-transport');
const { CODES, AGENT_ERROR_CODES } = require('../src/core/status-model');
const { TRANSIENT_FORM_ERRORS } = require('../src/core/login-automation');

const ROOT = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const agentSource = read('src/automation/java/DataCenterAgent.java');
const helperSource = read('src/automation/java/AttachHelper.java');
const nodeSource = `${read('src/core/login-automation.js')}\n${read('src/core/datacenter-discovery.js')}`;

test('协议版本常量与内联前缀在 Node 与 Java 两端一致', () => {
  assert.equal(PROTOCOL_VERSION, 2);
  assert.equal(INLINE_PAYLOAD_PREFIX, 'v2:');
  assert.ok(helperSource.includes(`"${INLINE_PAYLOAD_PREFIX}"`), 'AttachHelper 必须定义相同前缀常量');
  assert.ok(agentSource.includes(`"${INLINE_PAYLOAD_PREFIX}"`), 'DataCenterAgent 必须按相同前缀判定 v2 载荷');
  assert.ok(helperSource.includes(KEY_ENVIRONMENT_VARIABLE), 'AttachHelper 必须读取同一密钥环境变量名');
  assert.ok(nodeSource.includes(KEY_ENVIRONMENT_VARIABLE) || read('src/automation/control-transport.js').includes(KEY_ENVIRONMENT_VARIABLE));
});

test('Node 发出的指令名 Agent 都能识别，Agent 回写的结果码 Node 都能解析', () => {
  for (const command of ['LOGIN', 'VERIFY_LOGIN']) {
    assert.ok(nodeSource.includes(`'${command}'`), `Node 应发送 ${command}`);
    assert.ok(agentSource.includes(`"${command}"`), `Agent 必须识别 ${command}`);
  }
  for (const token of ['SUBMITTED', 'LOGIN_SUCCEEDED', 'ERROR:']) {
    assert.ok(agentSource.includes(`"${token}`) || agentSource.includes(token), `Agent 必须写出 ${token}`);
    assert.ok(nodeSource.includes(token), `Node 必须解析 ${token}`);
  }
});

test('Agent 回写的业务错误码与 status-model 的 agent 码集合一致，Node 瞬态/永久分类与模型一致', () => {
  // 两种回写形式：writeError(path, "CODE") 与直接写出 "ERROR:CODE"；writeError(path, 异常类名) 为动态值不入表（§3 透传）。
  const emitted = new Set([
    ...[...agentSource.matchAll(/writeError\(\s*\w+\s*,\s*"([A-Z_]+)"\s*\)/g)].map(match => match[1]),
    ...[...agentSource.matchAll(/"ERROR:([A-Z_]+)"/g)].map(match => match[1])
  ]);
  assert.ok(emitted.has('LOGIN_REJECTED') && emitted.has('COMBO_NOT_FOUND'), '提取规则失效：未识别出已知回写码');
  for (const code of emitted) assert.ok(CODES[code], `Agent 回写码 ${code} 必须登记`);
  assert.deepEqual([...AGENT_ERROR_CODES].sort(), [...emitted].sort(), 'status-model 的 agent 码集合必须与 Agent 实际回写码一致');
  // Node 侧：瞬态表单错误允许重试；LOGIN_REJECTED 与 *_VERIFY_FAILED 为永久失败，RunCoordinator 不得重试。
  for (const code of AGENT_ERROR_CODES) assert.equal(CODES[code].retryable === true, TRANSIENT_FORM_ERRORS.has(code), `${code} 的 retryable 必须与 Node 瞬态判定一致`);
  for (const code of ['LOGIN_REJECTED', 'DATACENTER_VERIFY_FAILED', 'USERNAME_VERIFY_FAILED']) assert.equal(CODES[code].retryable, undefined, `${code} 为永久失败码`);
});

test('协议文档覆盖版本、前缀、密钥变量、指令名、超时常量与变更流程', () => {
  const doc = read('docs/automation-protocol.md');
  for (const required of ['PROTOCOL_VERSION = 2', INLINE_PAYLOAD_PREFIX, KEY_ENVIRONMENT_VARIABLE, 'LOGIN', 'VERIFY_LOGIN', 'timeoutMs: 15000', '## 8. 协议治理', '### 8.5 变更流程']) {
    assert.ok(doc.includes(required), `协议文档缺少 ${required}`);
  }
});
