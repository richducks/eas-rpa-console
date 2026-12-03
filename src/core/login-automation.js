const fs = require('fs');
const os = require('os');
const path = require('path');
const { findLoginWindow } = require('./windowing');
const { currentPlatform } = require('../platform');
const { sealControl } = require('../automation/control-transport');
const { buildChildEnvironment } = require('./launch-environment');

const encode = value => Buffer.from(String(value), 'utf8').toString('base64');
const TRANSIENT_FORM_ERRORS = new Set([
  'LOGIN_AUTOMATION_FAILED',
  'DATACENTER_NOT_FOUND',
  'COMBO_NOT_FOUND',
  'USERNAME_FIELD_NOT_FOUND',
  'PASSWORD_FIELD_NOT_FOUND',
  'LOGIN_BUTTON_NOT_FOUND'
]);
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function automateLogin({ pid, account, password, spec, environment, config, helperJar, agentJar, isCancelled, notify = null, attachHelper = null, wait = sleep, platform = currentPlatform }) {
  const runAttach = attachHelper || platform.runTool.bind(platform);
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-rpa-login-'));
  const outputPath = path.join(temporaryDirectory, 'result.txt');
  // 控制指令（含凭据）经 AES-256-GCM 加密落盘，一次性密钥通过环境变量交给 AttachHelper；见 control-transport.js。
  // S2-06：AttachHelper 只继承白名单系统变量（保证 Windows SystemRoot 等不缺失）+ 一次性密钥，不再整份继承主进程环境。
  const attachEnvironment = extra => buildChildEnvironment({ platform, parentEnv: process.env, extra });
  const attach = async (javaExecutable, classPath, pid, agentJar, lines) => {
    const control = sealControl(temporaryDirectory, lines);
    return runAttach(javaExecutable, ['-cp', classPath, 'easrpa.AttachHelper', String(pid), agentJar, control.controlPath],
      { timeoutMs: 15000, maxBuffer: 64 * 1024, windowsHide: true, environment: attachEnvironment(control.environment) });
  };
  try {
    const javaHome = path.resolve(spec.workingDirectory, '..', '..', 'clientjdk');
    const javaExecutable = path.join(javaHome, 'bin', platform.javaExecutableName);
    const classPath = [helperJar, path.join(javaHome, 'lib', 'tools.jar')].join(platform.classPathDelimiter);
    const deadline = Date.now() + config.global.startup_timeout_seconds * 1000;
    let errorCode = 'LOGIN_AUTOMATION_FAILED';
    let attachReason = null;
    while (Date.now() < deadline) {
      if (isCancelled?.()) throw Object.assign(new Error('任务已停止'), { code: 'TASK_CANCELLED' });
      try {
        await attach(javaExecutable, classPath, pid, agentJar, ['LOGIN', encode(outputPath), encode(account.data_center), encode(account.username), encode(password)]);
        const result = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8').trim() : '';
        if (result === 'SUBMITTED') break;
        errorCode = result.startsWith('ERROR:') ? result.slice(6) : 'LOGIN_AUTOMATION_FAILED';
        if (!TRANSIENT_FORM_ERRORS.has(errorCode)) throw Object.assign(new Error('EAS 登录表单填写失败'), { code: errorCode, permanent: true });
      } catch (error) {
        if (error.permanent) throw error;
        // AttachHelper 异常退出时 execFile 的 error.code 是数值退出码，不能当错误码用；
        // 统一归为附着失败并保留工具 stderr 的首行（Attach 失败 / 版本不兼容原因）供排障。
        errorCode = typeof error.code === 'string' && error.code ? error.code : 'LOGIN_AGENT_ATTACH_FAILED';
        attachReason = describeToolFailure(error);
      }
      await wait(Math.max(250, config.global.poll_interval_seconds * 1000));
    }
    const result = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8').trim() : '';
    if (result !== 'SUBMITTED') throw Object.assign(new Error('等待 EAS 登录表单加载超时'), { code: errorCode, details: attachReason ? { reason: attachReason } : undefined });
    const verifyDeadline = Date.now() + config.global.login_timeout_seconds * 1000;
    if (platform.loginVerificationMode === 'agent') {
      let captchaNotified = false;
      while (Date.now() < verifyDeadline) {
        if (isCancelled?.()) throw Object.assign(new Error('任务已停止'), { code: 'TASK_CANCELLED' });
        try {
          await attach(javaExecutable, classPath, pid, agentJar, ['VERIFY_LOGIN', encode(outputPath)]);
          const verification = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8').trim() : '';
          if (verification === 'LOGIN_SUCCEEDED') return { backend: 'java-swing-agent' };
          if (verification === 'ERROR:LOGIN_REJECTED') throw Object.assign(new Error('EAS 提示账号或密码错误，请修改密码后重试'), { code: 'LOGIN_REJECTED', permanent: true });
          // 验证码属于"等待人工"而非失败：首次检测到时通过 notify 通知 UI，之后继续轮询直到用户输完验证码。
          const captchaPending = verification === 'LOGIN_PENDING_CAPTCHA';
          if (captchaPending && !captchaNotified) {
            captchaNotified = true;
            notify?.({ message: '检测到验证码，请在 EAS 登录窗口手动输入验证码并点击登录，自动化将继续等待结果' });
          }
        } catch (error) {
          if (error.permanent) throw error;
        }
        await wait(Math.max(500, config.global.poll_interval_seconds * 1000));
      }
      throw Object.assign(new Error(captchaNotified
        ? '等待登录结果超时：期间检测到验证码，请确认已在 EAS 窗口手动输入验证码并点击登录'
        : '提交后登录窗口仍未关闭，请检查账号密码或客户端提示'), { code: 'LOGIN_VERIFY_TIMEOUT' });
    }
    while (Date.now() < verifyDeadline) {
      if (isCancelled?.()) throw Object.assign(new Error('任务已停止'), { code: 'TASK_CANCELLED' });
      const loginWindow = await findLoginWindow({ pid, title: config.ui.login_window_title, sessionType: environment.session.type, tools: environment.tools, platform });
      if (!loginWindow) return { backend: 'java-swing-agent' };
      await new Promise(resolve => setTimeout(resolve, config.global.poll_interval_seconds * 1000));
    }
    throw Object.assign(new Error('提交后登录窗口未关闭'), { code: 'LOGIN_VERIFY_TIMEOUT' });
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

/** 从 runTool 的拒绝对象里取最有信息量的一行：优先 stderr 首行（AttachHelper 异常 cause），其次 stdout，最后 message。 */
function describeToolFailure(error) {
  const firstLine = text => String(text || '').split('\n').map(line => line.trim()).find(Boolean) || '';
  const reason = firstLine(error.stderr).replace(/^Exception in thread "[^"]*" /, '') || firstLine(error.stdout) || String(error.message || error).trim();
  return reason.slice(0, 300);
}

module.exports = { automateLogin, TRANSIENT_FORM_ERRORS };
