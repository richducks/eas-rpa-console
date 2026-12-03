const test = require('node:test');
const assert = require('node:assert/strict');
const { buildChildEnvironment, COMMON_VARIABLES, PLATFORM_VARIABLES } = require('../src/core/launch-environment');
const { ProcessManager } = require('../src/core/process-manager');
const { currentPlatform } = require('../src/platform');

const SECRET_PARENT_ENV = Object.freeze({
  PATH: '/usr/bin:/bin', HOME: '/home/u', LANG: 'zh_CN.UTF-8', USER: 'u', TMPDIR: '/tmp', JAVA_HOME: '/opt/jdk',
  DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  OPENAI_API_KEY: 'sk-SECRET', AWS_SECRET_ACCESS_KEY: 'SECRET', GITHUB_TOKEN: 'SECRET', HTTP_PROXY: 'http://user:pass@proxy:1', HTTPS_PROXY: 'http://user:pass@proxy:1',
  EAS_RPA_USER_DATA_DIR: '/tmp/x', EAS_CONTROL_KEY: 'SECRET'.repeat(4), NODE_OPTIONS: '--inspect=0.0.0.0:9229', LD_PRELOAD: '/tmp/evil.so', DBUS_SESSION_BUS_ADDRESS_DUMMY: 'x',
  SystemRoot: 'C:\\Windows', windir: 'C:\\Windows', APPDATA: 'C:\\Users\\u\\AppData\\Roaming'
});

test('Linux：只保留通用 + 桌面会话白名单，丢弃密钥、代理密码、应用自身变量与注入类变量', () => {
  const env = buildChildEnvironment({ platform: { id: 'linux' }, parentEnv: SECRET_PARENT_ENV });
  assert.deepEqual(Object.keys(env).sort(), ['DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'HOME', 'JAVA_HOME', 'LANG', 'PATH', 'TMPDIR', 'USER', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'].sort());
  for (const leaked of ['OPENAI_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'HTTP_PROXY', 'HTTPS_PROXY', 'EAS_RPA_USER_DATA_DIR', 'EAS_CONTROL_KEY', 'NODE_OPTIONS', 'LD_PRELOAD', 'SystemRoot']) assert.equal(leaked in env, false, `${leaked} 不应传给子进程`);
});

test('Windows：变量名大小写不敏感匹配，保留 SystemRoot/APPDATA 等；未在白名单的仍丢弃', () => {
  const env = buildChildEnvironment({ platform: { id: 'windows' }, parentEnv: { ...SECRET_PARENT_ENV, Path: 'C:\\bin', USERNAME: 'u' } });
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.equal(env.windir, 'C:\\Windows');
  assert.equal(env.APPDATA, 'C:\\Users\\u\\AppData\\Roaming');
  assert.equal(env.Path, 'C:\\bin');
  assert.equal(env.USERNAME, 'u');
  assert.equal('DISPLAY' in env, false);
  assert.equal('OPENAI_API_KEY' in env, false);
});

test('macOS 与未知平台：各自白名单生效，未知平台按 generic 处理', () => {
  const mac = buildChildEnvironment({ platform: { id: 'macos' }, parentEnv: { HOME: '/h', XPC_FLAGS: '0x0', DISPLAY: ':0', PATH: '/bin' } });
  assert.deepEqual(mac, { HOME: '/h', XPC_FLAGS: '0x0', DISPLAY: ':0', PATH: '/bin' });
  const generic = buildChildEnvironment({ platform: {}, parentEnv: { HOME: '/h', DISPLAY: ':0', DBUS_SESSION_BUS_ADDRESS: 'x' } });
  assert.deepEqual(generic, { HOME: '/h', DISPLAY: ':0' });
});

test('显式 extra 只接受合法命名的字符串；非字符串、__proto__ 与非法键名被忽略，不修改父环境', () => {
  // JSON.parse 会把 "__proto__" 创建为普通自有属性，模拟恶意来源。
  const parentEnv = JSON.parse('{"PATH":"/bin","__proto__":"x"}');
  const extra = JSON.parse('{"EAS_CONTROL_KEY":"abc","BAD-KEY":"x","NUM":5,"__proto__":"x","constructor":"y"}');
  const before = Object.keys(parentEnv);
  const env = buildChildEnvironment({ platform: { id: 'linux' }, parentEnv, extra });
  assert.deepEqual(env, { PATH: '/bin', EAS_CONTROL_KEY: 'abc' });
  assert.equal(Object.getPrototypeOf(env), Object.prototype);
  assert.deepEqual(Object.keys(parentEnv), before);
});

test('ProcessManager.launch 把白名单环境传给 spawnProcess，而不是整份 process.env', () => {
  let captured = null;
  const platform = { id: 'linux', spawnProcess: (_spec, options) => { captured = options; return { pid: 424242, stderr: { on() {} }, once() {} }; }, processIdentity: () => null, isProcessAlive: () => false, descendants: () => [] };
  process.env.EAS_RPA_TEST_SECRET = 'leak-me';
  try {
    new ProcessManager(platform).launch({ executable: 'x', args: [], environment: { EAS_EXTRA: 'ok' } }, { runId: 'r' });
  } finally {
    delete process.env.EAS_RPA_TEST_SECRET;
  }
  assert.equal(captured.environment.EAS_RPA_TEST_SECRET, undefined);
  assert.equal(captured.environment.PATH, process.env.PATH);
  assert.equal(captured.environment.EAS_EXTRA, 'ok');
});

test('真实子进程只看到白名单变量（Linux 实测）', async () => {
  if (process.platform !== 'linux') return;
  process.env.EAS_RPA_TEST_SECRET = 'leak-me';
  let child;
  try {
    const environment = buildChildEnvironment({ platform: currentPlatform, parentEnv: process.env });
    child = currentPlatform.spawnProcess({ executable: process.execPath, args: ['-e', 'process.stdout.write(JSON.stringify(Object.keys(process.env)))'], workingDirectory: process.cwd() }, { stdio: ['ignore', 'pipe', 'ignore'], environment });
    const stdout = await new Promise((resolve, reject) => { let out = ''; child.stdout.on('data', c => { out += c; }); child.once('exit', () => resolve(out)); child.once('error', reject); });
    const names = JSON.parse(stdout);
    assert.equal(names.includes('EAS_RPA_TEST_SECRET'), false);
    for (const name of names) assert.ok([...COMMON_VARIABLES, ...PLATFORM_VARIABLES.linux].includes(name), `子进程出现了白名单外变量 ${name}`);
  } finally {
    delete process.env.EAS_RPA_TEST_SECRET;
    if (child && child.exitCode === null) child.kill('SIGKILL');
  }
});

test('白名单本身不含任何秘密类变量名', () => {
  const all = [...COMMON_VARIABLES, ...Object.values(PLATFORM_VARIABLES).flat()];
  for (const name of all) assert.doesNotMatch(name, /KEY|TOKEN|SECRET|PASSWORD|PROXY|CREDENTIAL/i, `${name} 不应在白名单`);
});
