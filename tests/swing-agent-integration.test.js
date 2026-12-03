'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { currentPlatform } = require('../src/platform');
const { DEFAULT_CONFIG } = require('../src/core/config');
const { automateLogin } = require('../src/core/login-automation');
const { findLoginWindow } = require('../src/core/windowing');

// 集成测试：用仓库内已构建的 attach-helper.jar / datacenter-agent.jar 附着到一个真实的、带 GUI 的 JVM
// （模拟 EAS 登录窗口，src/automation/mock/MockEasLogin.java），验证 S3-02 的主路径——
// Attach、控件识别、数据中心枚举、填表提交、登录结果轮询与 X11 窗口关闭判定。
// 需要：Linux + Xvfb + 带 GUI 库的 JDK（存在 lib/libawt_xawt.so，可用 EASRPA_TEST_JAVA_HOME 指定）；缺任一项则跳过并说明原因。

const ROOT = path.join(__dirname, '..');
const HELPER_JAR = path.join(ROOT, 'build', 'java', 'attach-helper.jar');
const AGENT_JAR = path.join(ROOT, 'build', 'java', 'datacenter-agent.jar');
const PROBE_JAR = path.join(ROOT, 'build', 'java', 'control-tree-probe.jar');
const MOCK_SOURCE = path.join(ROOT, 'src', 'automation', 'mock', 'MockEasLogin.java');
const LOGIN_TITLE = '金蝶EAS Cloud系统登录';
const MAIN_TITLE = '主控台';
const EXPECTED_PASSWORD = 'correct-horse-battery-staple';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function findGuiJavaHome() {
  const override = process.env.EASRPA_TEST_JAVA_HOME;
  if (override && fs.existsSync(path.join(override, 'bin', 'java'))) return path.resolve(override);
  const candidates = [];
  const jvmRoot = '/usr/lib/jvm';
  if (fs.existsSync(jvmRoot)) {
    for (const name of fs.readdirSync(jvmRoot)) candidates.push(path.join(jvmRoot, name));
  }
  // 原型阶段为 headless 系统准备的本地 GUI JDK 副本（prototype/java-agent/run-prototype.sh 生成）
  candidates.push(path.join(ROOT, 'prototype', 'java-agent', 'build', 'jdk11'));
  return candidates.find(dir => fs.existsSync(path.join(dir, 'lib', 'libawt_xawt.so')) && fs.existsSync(path.join(dir, 'bin', 'javac'))) || null;
}

const JAVA_HOME = findGuiJavaHome();
const XVFB = ['/usr/bin/Xvfb', '/usr/X11/bin/Xvfb'].find(file => fs.existsSync(file)) || null;
const skipReason = process.platform !== 'linux' ? '仅 Linux（Xvfb + jdk.attach）运行'
  : !JAVA_HOME ? '需要带 GUI 库的 JDK（存在 lib/libawt_xawt.so 与 bin/javac）；用 EASRPA_TEST_JAVA_HOME 指向其目录'
    : !XVFB ? '需要 Xvfb（apt install xvfb）'
      : !fs.existsSync(HELPER_JAR) || !fs.existsSync(AGENT_JAR) || !fs.existsSync(PROBE_JAR) ? '缺少 build/java 下的 Agent jar（见 scripts/build-java.sh 构建）'
        : false;

async function startXvfb() {
  for (let number = 90; number < 200; number += 1) {
    if (fs.existsSync(`/tmp/.X${number}-lock`)) continue;
    const child = spawn(XVFB, [`:${number}`, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
    const socket = `/tmp/.X11-unix/X${number}`;
    const deadline = Date.now() + 8000;
    while (!fs.existsSync(socket) && Date.now() < deadline) await sleep(50);
    if (fs.existsSync(socket)) return { display: `:${number}`, child };
    child.kill('SIGKILL');
  }
  throw new Error('无法启动 Xvfb：90–199 号显示均不可用');
}

function startMock({ javaHome, classes, display, stateFile, cwd }) {
  const child = spawn(path.join(javaHome, 'bin', 'java'), [`-Deasrpa.stateFile=${stateFile}`, '-cp', classes, 'easrpa.mock.MockEasLogin'], {
    cwd,
    // 白名单环境与生产 launch-environment 保持一致：UTF-8 locale 必需（C/POSIX locale 下 JVM 读 java.security 失败）
    env: { PATH: process.env.PATH, HOME: os.homedir(), LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', DISPLAY: display, EASRPA_MOCK_PASSWORD: EXPECTED_PASSWORD },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stderrLog = () => stderr;
  return child;
}

async function waitFor(check, { timeoutMs = 20000, intervalMs = 100, process: child, message }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    if (child && child.exitCode !== null) throw new Error(`${message}：模拟 EAS 进程已退出（code ${child.exitCode}）\n${child.stderrLog()}`);
    await sleep(intervalMs);
  }
  throw new Error(`${message}：${timeoutMs}ms 内未就绪`);
}

const readState = file => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n').filter(Boolean).map(line => line.split('\t'));

function buildLoginDriver({ config, spec, platform }) {
  return ({ pid, password, isCancelled }) => automateLogin({
    pid, password, spec, config, platform, isCancelled,
    account: { data_center: 'EAS88 开发', username: 'alice' },
    environment: { session: { type: 'x11' } },
    helperJar: HELPER_JAR,
    agentJar: AGENT_JAR,
  });
}

test('Swing Agent 集成：附着模拟 EAS 登录窗口 JVM，枚举数据中心、填表提交、校验登录结果与窗口关闭', { skip: skipReason, timeout: 180000 }, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-rpa-agent-it-'));
  const stateFile = path.join(temp, 'mock-state.txt');
  const classes = path.join(temp, 'classes');
  fs.mkdirSync(classes);
  execFileSync(path.join(JAVA_HOME, 'bin', 'javac'), ['--release', '8', '-encoding', 'UTF-8', '-d', classes, MOCK_SOURCE]);
  // automateLogin 按 <workingDirectory>/../../clientjdk 定位 JVM；用符号链接指向带 GUI 库的 JDK
  fs.symlinkSync(JAVA_HOME, path.join(temp, 'clientjdk'));
  const spec = { workingDirectory: path.join(temp, 'client', 'bin') };
  const javaExecutable = path.join(temp, 'clientjdk', 'bin', 'java');
  const classPath = [HELPER_JAR, path.join(temp, 'clientjdk', 'lib', 'tools.jar')].join(':');
  const config = structuredClone(DEFAULT_CONFIG);
  config.global.startup_timeout_seconds = 30;
  config.global.login_timeout_seconds = 20;
  config.global.poll_interval_seconds = 0.5;

  const xvfb = await startXvfb();
  const previousDisplay = process.env.DISPLAY;
  process.env.DISPLAY = xvfb.display;
  let mock = null;
  t.after(() => {
    if (mock && mock.exitCode === null) mock.kill('SIGTERM');
    if (xvfb.child.exitCode === null) xvfb.child.kill('SIGTERM');
    if (previousDisplay === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = previousDisplay;
    fs.rmSync(temp, { recursive: true, force: true });
  });

  mock = startMock({ javaHome: JAVA_HOME, classes, display: xvfb.display, stateFile, cwd: temp });
  await waitFor(() => readState(stateFile).some(([step]) => step === 'READY'), { process: mock, message: '等待模拟登录窗口显示' });
  const pid = mock.pid;
  t.diagnostic(`JAVA_HOME=${JAVA_HOME} DISPLAY=${xvfb.display} mock pid=${pid}`);

  await t.test('数据中心枚举：v1 明文协议直接从目标 JVM 的下拉框读出全部选项', async () => {
    const outputPath = path.join(temp, 'options.txt');
    fs.writeFileSync(outputPath, '');
    await currentPlatform.runTool(javaExecutable, ['-cp', classPath, 'easrpa.AttachHelper', String(pid), AGENT_JAR, outputPath], { timeoutMs: 20000 });
    const options = fs.readFileSync(outputPath, 'utf8').trim().split('\n').map(line => Buffer.from(line, 'base64').toString('utf8'));
    assert.deepEqual(options, ['EAS88 开发', 'EAS90 测试', 'EAS 生产']);
  });

  await t.test('组件树探测：ControlTreeProbe dump 登录窗口结构与控件识别依据', async () => {
    const dumpPath = path.join(temp, 'probe-dump.json');
    fs.writeFileSync(dumpPath, '');
    await currentPlatform.runTool(javaExecutable, ['-cp', classPath, 'easrpa.AttachHelper', String(pid), PROBE_JAR, dumpPath], { timeoutMs: 20000 });
    const raw = fs.readFileSync(dumpPath, 'utf8');
    const dump = JSON.parse(raw);
    assert.equal(dump.windows.length, 1);
    assert.equal(dump.windows[0].title, LOGIN_TITLE);
    const collect = (node, out) => {
      out.push(node);
      for (const child of node.children || []) collect(child, out);
    };
    const nodes = [];
    collect(dump.windows[0].root, nodes);
    assert.ok(nodes.length > 1, '组件树应有多个节点');
    // 安全约束：JTextComponent 内容（含密码）永不落盘，密码框只留 password 标记
    assert.ok(!raw.includes(EXPECTED_PASSWORD), '探测输出不得含密码');
    assert.ok(nodes.some(node => node.class.endsWith('JPasswordField')), '密码框应为 JPasswordField');
    assert.ok(nodes.find(node => node.password).text === null, '密码框不得携带文本内容');
    const combo = nodes.find(node => node.items && node.items.length > 0);
    assert.ok(combo, '应有数据中心下拉框');
    assert.deepEqual(combo.items, ['EAS88 开发', 'EAS90 测试', 'EAS 生产']);
    // text 只承载 JLabel/AbstractButton 的静态显示文本，可作控件识别依据
    for (const node of nodes) {
      assert.ok(node.text === null || typeof node.text === 'string', `text 必须为 null 或字符串（${node.class}）`);
    }
  });

  const x11Tools = { xwininfo: true, xprop: true };
  await t.test('等待登录窗口：xwininfo + xprop 按标题匹配并经 _NET_WM_PID 确认归属目标进程', async () => {
    const window = await findLoginWindow({ pid, title: LOGIN_TITLE, sessionType: 'x11', tools: x11Tools, platform: currentPlatform });
    assert.ok(window, '登录窗口应可被探测到');
    assert.equal(window.pid, pid);
    assert.equal(window.backend, 'xwininfo');
  });

  const attachCalls = [];
  const agentPlatform = {
    ...currentPlatform,
    loginVerificationMode: 'agent',
    runTool: (...args) => { attachCalls.push(args); return currentPlatform.runTool(...args); },
  };
  const login = buildLoginDriver({ config, spec, platform: agentPlatform });

  await t.test('错误密码：目标 JVM 显示"用户名或密码错误"，Agent 回写 LOGIN_REJECTED，Node 判为永久失败', async () => {
    await assert.rejects(login({ pid, password: 'wrong-password' }), error => error.code === 'LOGIN_REJECTED' && error.permanent === true);
    const steps = readState(stateFile);
    assert.ok(steps.some(([step, user, center, matched]) => step === 'ATTEMPT' && user === 'alice' && center === 'EAS88 开发' && matched === 'false'), '目标 JVM 应记录一次密码不匹配的登录尝试');
    assert.ok(steps.some(([step]) => step === 'REJECTED'));
  });

  await t.test('正确密码：LOGIN → SUBMITTED，VERIFY_LOGIN 先见到 LOGIN_PENDING 再 LOGIN_SUCCEEDED；密码只在目标 JVM 内比对、不落盘', async () => {
    const verifyCallsBefore = attachCalls.length;
    const result = await login({ pid, password: EXPECTED_PASSWORD });
    assert.deepEqual(result, { backend: 'java-swing-agent' });
    // 1 次 LOGIN + 至少 2 次 VERIFY_LOGIN：模拟客户端延迟 1.2 s 才切换主界面，期间轮询必须得到 PENDING 而非提前成功
    assert.ok(attachCalls.length - verifyCallsBefore >= 3, `应至少 3 次 attach（实际 ${attachCalls.length - verifyCallsBefore}）`);
    const steps = readState(stateFile);
    assert.ok(steps.some(([step, , , matched]) => step === 'ATTEMPT' && matched === 'true'));
    assert.ok(steps.some(([step]) => step === 'MAIN'));
    assert.equal(fs.readFileSync(stateFile, 'utf8').includes(EXPECTED_PASSWORD), false, '状态文件不得含密码');
  });

  await t.test('登录成功后：原 PID 的登录窗口已不存在，仅剩主控台窗口（窗口关闭判定可替代 Agent 校验）', async () => {
    const find = title => findLoginWindow({ pid, title, sessionType: 'x11', tools: x11Tools, platform: currentPlatform });
    await waitFor(async () => (await find(LOGIN_TITLE)) === null, { timeoutMs: 5000, message: '登录窗口应已关闭' });
    const main = await find(MAIN_TITLE);
    assert.ok(main, '主控台窗口应可被探测到');
    assert.equal(main.pid, pid);
  });

  await t.test('Attach 失败：目标 PID 不存在时，每次附着立即失败，最终以 LOGIN_AGENT_ATTACH_FAILED 结束并保留 AttachHelper 给出的原因', async () => {
    const failing = structuredClone(config);
    failing.global.startup_timeout_seconds = 2;
    const before = attachCalls.length;
    await assert.rejects(buildLoginDriver({ config: failing, spec, platform: agentPlatform })({ pid: 999999, password: 'x' }), error => {
      assert.equal(error.code, 'LOGIN_AGENT_ATTACH_FAILED');
      assert.match(error.details?.reason || '', /\S/);
      return true;
    });
    assert.ok(attachCalls.length - before >= 2, '应在超时内重试附着');
  });
});
