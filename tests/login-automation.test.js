const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { automateLogin } = require('../src/core/login-automation');
const { decryptControl, KEY_ENVIRONMENT_VARIABLE } = require('../src/automation/control-transport');

// 模拟 AttachHelper v2：用环境变量中的一次性密钥解密控制文件，按指令回写结果。
// 返回 { calls: [{ args, raw, plaintext }] } 供安全断言检查命令行与文件内容。
function fakeAttachHelper(onCommand) {
  const calls = [];
  const attachHelper = async (_java, args, options) => {
    const controlPath = args.at(-1);
    const raw = fs.readFileSync(controlPath);
    const plaintext = decryptControl(Buffer.from(options.environment[KEY_ENVIRONMENT_VARIABLE], 'hex'), raw);
    const lines = plaintext.split('\n');
    calls.push({ args, raw, plaintext, options });
    onCommand(lines, Buffer.from(lines[1], 'base64').toString('utf8'));
  };
  return { attachHelper, calls };
}

const baseOptions = {
  pid: 123,
  account: { data_center: '生产中心', username: 'user' },
  spec: { workingDirectory: 'C:\\EAS\\client\\bin' },
  environment: { session: { type: 'windows' }, tools: {} },
  config: { global: { startup_timeout_seconds: 2, login_timeout_seconds: 1, poll_interval_seconds: 0.01 }, ui: {} },
  helperJar: 'helper.jar', agentJar: 'agent.jar',
  wait: async () => {},
  platform: { javaExecutableName: 'java.exe', classPathDelimiter: ';', loginVerificationMode: 'agent' }
};

test('登录表单尚未加载时持续重试，加载完成后填写并提交', async () => {
  let attempts = 0;
  const { attachHelper } = fakeAttachHelper((lines, outputPath) => {
    if (lines[0] === 'VERIFY_LOGIN') return fs.writeFileSync(outputPath, 'LOGIN_SUCCEEDED\n');
    attempts += 1;
    fs.writeFileSync(outputPath, attempts < 3 ? 'ERROR:DATACENTER_NOT_FOUND\n' : 'SUBMITTED\n');
  });
  const result = await automateLogin({ ...baseOptions, password: 'secret', attachHelper });
  assert.equal(attempts, 3);
  assert.equal(result.backend, 'java-swing-agent');
});

test('EAS 返回密码错误时登录任务明确失败', async () => {
  const { attachHelper } = fakeAttachHelper((lines, outputPath) => {
    fs.writeFileSync(outputPath, lines[0] === 'VERIFY_LOGIN' ? 'ERROR:LOGIN_REJECTED\n' : 'SUBMITTED\n');
  });
  await assert.rejects(() => automateLogin({ ...baseOptions, password: 'wrong', attachHelper }), error => error.code === 'LOGIN_REJECTED');
});

test('密码不出现在临时文件、命令行或环境变量中，只以密文+一次性密钥传输', async () => {
  const password = 'S3crét-密码';
  const encoded = Buffer.from(password).toString('base64');
  const { attachHelper, calls } = fakeAttachHelper((lines, outputPath) => {
    fs.writeFileSync(outputPath, lines[0] === 'VERIFY_LOGIN' ? 'LOGIN_SUCCEEDED\n' : 'SUBMITTED\n');
  });
  await automateLogin({ ...baseOptions, password, attachHelper });
  assert.ok(calls.length >= 2);
  assert.equal(calls[0].plaintext.split('\n')[0], 'LOGIN');
  assert.equal(Buffer.from(calls[0].plaintext.split('\n')[4], 'base64').toString('utf8'), password);
  for (const call of calls) {
    const raw = call.raw.toString('latin1');
    assert.equal(raw.includes(password), false);
    assert.equal(raw.includes(encoded), false);
    const commandLine = call.args.join(' ');
    assert.equal(commandLine.includes(password), false);
    assert.equal(commandLine.includes(encoded), false);
    const env = JSON.stringify(call.options.environment);
    assert.equal(env.includes(password), false);
    assert.equal(env.includes(encoded), false);
    assert.match(call.options.environment[KEY_ENVIRONMENT_VARIABLE], /^[0-9a-f]{64}$/);
    assert.equal(call.args.at(-1).endsWith('control.txt'), false);
  }
});

test('检测到验证码时通知人工输入并继续等待登录结果', async () => {
  const password = 'SecretP@ss1';
  let verifies = 0;
  const notifications = [];
  const { attachHelper } = fakeAttachHelper((lines, outputPath) => {
    if (lines[0] === 'VERIFY_LOGIN') {
      verifies += 1;
      fs.writeFileSync(outputPath, verifies < 3 ? 'LOGIN_PENDING_CAPTCHA\n' : 'LOGIN_SUCCEEDED\n');
      return;
    }
    fs.writeFileSync(outputPath, 'SUBMITTED\n');
  });
  await automateLogin({ ...baseOptions, password, attachHelper, notify: payload => notifications.push(payload) });
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].message, /验证码/);
});

test('验证码等待超时的错误提示区分验证码场景', async () => {
  const password = 'SecretP@ss1';
  const { attachHelper } = fakeAttachHelper((lines, outputPath) => {
    if (lines[0] === 'VERIFY_LOGIN') { fs.writeFileSync(outputPath, 'LOGIN_PENDING_CAPTCHA\n'); return; }
    fs.writeFileSync(outputPath, 'SUBMITTED\n');
  });
  await assert.rejects(
    automateLogin({ ...baseOptions, password, attachHelper, notify: () => {} }),
    error => error.code === 'LOGIN_VERIFY_TIMEOUT' && /验证码/.test(error.message)
  );
});
