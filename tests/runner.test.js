const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_CONFIG } = require('../src/core/config');
const { FoundationRunner } = require('../src/core/runner');

function runtimeConfig() {
  const config = structuredClone(DEFAULT_CONFIG);
  config.clients = [{ id: 'c1', remark: '开发客户端', client_directory: null, desktop_file: null, command: [process.execPath, '-e', 'setInterval(()=>{},1000)'], working_directory: null, detected_version: '8.8', data_centers: ['测试中心'] }];
  config.active_client_id = 'c1';
  config.accounts = [{ id: 'test-account', client_id: 'c1', name: '测试账号', enabled: true, data_center: '测试中心', username: 'tester', password_keyring_service: 'eascloud-rpa-test', password_keyring_key: 'test-account' }];
  return config;
}

test('状态机使用账号绑定的客户端完成登录', async () => {
  const config = runtimeConfig(); const entries = []; const events = []; let probedClientId = null;
  const processManager = { launch: () => ({ pid: 100, exited: false }), waitUntilAlive: async () => true, waitForDescendant: async () => ({ pid: 101, command: '/java com.kingdee.eas' }), registerOwnedPid: () => ({ pid: 101 }), isAlive: () => true, stopOwned: () => ({ stopped: true }), stopRun: () => ({ stopped: true, count: 2 }) };
  const runner = new FoundationRunner({ processManager, logger: { createRunId: () => 'test-run', write: (_l,_e,entry) => entries.push(entry) }, emit: e => events.push(e), dependencies: {
    getCredential: async () => ({ available: true, password: 'not-a-real-password' }),
    probeEnvironment: async (_config, options) => { probedClientId = options.clientId; return { session: { type: 'x11' }, tools: { wmctrl: true } }; },
    waitForLoginWindow: async options => ({ id: '0xbeef', pid: options.pid, title: '金蝶EAS Cloud系统登录', backend: 'test' }), automateLogin: async () => ({ backend: 'test' })
  }});
  const result = await runner.run(config);
  assert.equal(result.status, 'SUCCESS'); assert.equal(probedClientId, 'c1');
  assert.deepEqual(events.map(e => e.stage), ['VALIDATE_CONFIG','VALIDATE_CREDENTIAL','DISCOVER_ENV','RESOLVE_CLIENT','START_CLIENT','WAIT_PROCESS','WAIT_LOGIN_WINDOW','CONCEAL_LOGIN_WINDOW','SELECT_DATACENTER','SET_USERNAME','SET_PASSWORD','SUBMIT_LOGIN','VERIFY_LOGIN','SUCCESS']);
  assert.equal(events.every(event => event.attempt === 1 && event.maxAttempts === 1), true);
  // 终态事件携带逐阶段时间线（S3-09 可观测性），每个阶段都有起止时间与分组。
  const timeline = result.stageTimeline;
  assert.deepEqual(timeline.map(entry => entry.stage + ':' + entry.status), ['VALIDATE_CONFIG:COMPLETE','VALIDATE_CREDENTIAL:COMPLETE','DISCOVER_ENV:COMPLETE','RESOLVE_CLIENT:COMPLETE','START_CLIENT:COMPLETE','WAIT_PROCESS:COMPLETE','WAIT_LOGIN_WINDOW:COMPLETE','CONCEAL_LOGIN_WINDOW:COMPLETE','SELECT_DATACENTER:COMPLETE','SET_USERNAME:COMPLETE','SET_PASSWORD:COMPLETE','SUBMIT_LOGIN:COMPLETE','VERIFY_LOGIN:COMPLETE']);
  assert.equal(timeline.every(entry => Number.isFinite(entry.durationMs) && entry.durationMs >= 0 && typeof entry.phase === 'string'), true);
  assert.equal(events.find(event => event.stage === 'START_CLIENT').launch && typeof events.find(event => event.stage === 'START_CLIENT').launch, 'object');
  assert.equal(JSON.stringify(events).includes('not-a-real-password'), false, '事件负载不得携带凭据或配置');
  assert.equal(runner.stop().stopped, true);
});

test('Linux AT-SPI 控件探针记录语义就绪度，但登录仍由稳定 Swing Agent 完成', async () => {
  const config = runtimeConfig(); const events = []; let probeCalls = 0; let automationCalls = 0;
  const processManager = { launch: () => ({ pid: 200, exited: false }), waitUntilAlive: async () => true, waitForDescendant: async () => ({ pid: 201, command: '/java com.kingdee.eas' }), registerOwnedPid: () => ({ pid: 201 }), isAlive: () => true, stopRun: () => ({ stopped: true, count: 2 }) };
  const runner = new FoundationRunner({ processManager, logger: { createRunId: () => 'probe-run', write: () => {} }, emit: event => events.push(event), dependencies: {
    getCredential: async () => ({ available: true, password: 'not-a-real-password' }),
    probeEnvironment: async () => ({ session: { type: 'x11' }, tools: { atspi: true } }),
    waitForLoginWindow: async options => ({ id: '0xcafe', pid: options.pid, title: '金蝶EAS Cloud系统登录', backend: 'atspi' }),
    probeLoginControls: async options => { probeCalls += 1; assert.equal(options.pid, 201); return { ok: true, ready: false, code: 'PARTIAL', signals: { dataCenter: true, username: true, password: false, loginButton: true } }; },
    automateLogin: async () => { automationCalls += 1; return { backend: 'java-swing-agent' }; }
  }});
  const result = await runner.run(config);
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.backend, 'java-swing-agent');
  assert.equal(probeCalls, 1); assert.equal(automationCalls, 1);
  const probeEvent = events.find(event => event.stage === 'PROBE_LOGIN_CONTROLS');
  assert.equal(probeEvent.backend, 'atspi-readonly');
  assert.equal(probeEvent.accessibility.ready, false);
  assert.match(probeEvent.message, /Swing Agent/);
});

test('账号绑定不存在客户端时明确失败且不启动进程', async () => {
  const config = runtimeConfig(); config.accounts[0].client_id = 'missing'; let launched = false;
  const runner = new FoundationRunner({ processManager: { launch: () => { launched = true; }, stopRun: () => ({ stopped: false }) }, logger: { createRunId: () => 'missing', write: () => {} } });
  const result = await runner.run(config);
  assert.equal(result.status, 'FAILED'); assert.equal(result.errorCode, 'CLIENT_NOT_FOUND'); assert.equal(launched, false);
});

test('运行中途失败时清空凭据并回收该 run 的全部进程', async () => {
  const config = runtimeConfig(); const credential = { available: true, password: 'secret' }; const stopped = [];
  const processManager = { launch: () => ({ pid: 10, exited: false }), waitUntilAlive: async () => true, waitForDescendant: async () => { throw Object.assign(new Error('timeout'), { code: 'EAS_JAVA_PROCESS_TIMEOUT' }); }, registerOwnedPid: () => ({ pid: 11 }), isAlive: () => true, stopRun: runId => { stopped.push(runId); return { stopped: true, count: 1 }; } };
  const runner = new FoundationRunner({ processManager, logger: { createRunId: () => 'run-fail', write: () => {} }, dependencies: { getCredential: async () => credential, probeEnvironment: async () => ({ session: { type: 'x11' }, tools: {} }) } });
  const result = await runner.run(config);
  assert.equal(result.status, 'FAILED'); assert.deepEqual(stopped, ['run-fail']); assert.equal(credential.password, null);
});
