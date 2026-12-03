const { validateConfig } = require('./config');
const { resolveLaunchSpec, publicLaunchSpec } = require('./launcher');
const { getCredential } = require('./credentials');
const { probeEnvironment } = require('./environment');
const { waitForLoginWindow } = require('./windowing');
const { automateLogin } = require('./login-automation');
const { currentPlatform } = require('../platform');
const { getClient } = require('./client-registry');
const { LoginStateMachine } = require('./login-state-machine');

// 执行单账号自动登录。阶段顺序、迁移合法性与终态由 LoginStateMachine 裁决（S3-01），
// 本类只负责每个阶段的具体动作、进程归属和凭据清理；对外事件统一经 event() 发送并写日志。
class FoundationRunner {
  constructor({ processManager, logger, emit, assets = {}, dependencies = {}, platform = currentPlatform }) {
    this.platform = platform;
    this.processManager = processManager;
    this.logger = logger;
    this.emit = emit || (() => {});
    this.assets = assets;
    const probeLoginControls = options => typeof platform.probeLoginControls === 'function' ? platform.probeLoginControls(options) : Promise.resolve(null);
    this.dependencies = { getCredential, probeEnvironment, waitForLoginWindow, automateLogin, probeLoginControls, ...dependencies };
    this.active = null;
    this.ready = [];
  }

  event(runId, accountId, stage, status, extra = {}) {
    const attempt = extra.attempt ?? this.active?.attempt ?? null;
    const maxAttempts = extra.maxAttempts ?? this.active?.maxAttempts ?? null;
    const payload = { runId, accountId, stage, status, timestamp: new Date().toISOString(), attempt, maxAttempts, ...extra };
    this.emit(payload);
    this.logger.write(status === 'FAILED' ? 'ERROR' : 'INFO', 'RUN_STATE_CHANGED', {
      run_id: runId, account_id: accountId, stage, status, pid: extra.pid || null, window_id: extra.window?.id || null,
      backend: extra.window?.backend || extra.backend || null, elapsed_ms: extra.elapsedMs || null,
      retry_count: attempt ? Math.max(0, attempt - 1) : 0, attempt, max_attempts: maxAttempts, error_code: extra.errorCode || null,
      accessibility: extra.accessibility || null
    });
    return payload;
  }

  async run(config, runOptions = {}) {
    if (this.active) throw Object.assign(new Error('已有任务正在运行'), { code: 'RUN_ALREADY_ACTIVE' });
    const runId = this.logger.createRunId();
    const startedAt = Date.now();
    let currentAccountId = null;
    let credential = null;
    const attempt = Number.isInteger(runOptions.attempt) && runOptions.attempt > 0 ? runOptions.attempt : 1;
    const maxAttempts = Number.isInteger(runOptions.maxAttempts) && runOptions.maxAttempts >= attempt ? runOptions.maxAttempts : attempt;
    this.active = { runId, cancelled: false, pid: null, attempt, maxAttempts };
    const machine = new LoginStateMachine({
      runId, attempt, maxAttempts,
      isCancelled: () => Boolean(this.active?.cancelled),
      onEvent: (stage, status, extra) => this.event(runId, currentAccountId, stage, status, extra)
    });
    const isCancelled = () => Boolean(this.active?.cancelled);
    const finish = error => {
      const elapsedMs = Date.now() - startedAt;
      const extra = { pid: this.active?.pid, errorCode: error.code || 'UNEXPECTED_ERROR', message: error.message, elapsedMs };
      if (error.code === 'TASK_CANCELLED') return machine.stop(extra);
      return machine.fail(extra.errorCode, extra.message, extra);
    };
    try {
      machine.enter('VALIDATE_CONFIG');
      const account = config.accounts.find(item => item.enabled);
      if (!account) throw Object.assign(new Error('没有已启用账号'), { code: 'NO_ENABLED_ACCOUNT' });
      const client = getClient(config, account.client_id);
      if (!client) throw Object.assign(new Error('账号绑定的 EAS 客户端不存在'), { code: 'CLIENT_NOT_FOUND' });
      const validation = validateConfig(config, { checkPaths: true, clientId: client.id, platform: this.platform });
      if (!validation.valid) throw Object.assign(new Error(validation.errors[0]), { code: 'CONFIG_INVALID', details: validation.errors });
      currentAccountId = account.id;
      machine.accountId = account.id;

      machine.enter('VALIDATE_CREDENTIAL');
      credential = await this.dependencies.getCredential(account.password_keyring_service, account.password_keyring_key, this.platform);
      if (!credential.available) throw Object.assign(new Error('Keyring 凭据缺失'), { code: credential.code });

      machine.enter('DISCOVER_ENV');
      const environment = await this.dependencies.probeEnvironment(config, { platform: this.platform, clientId: client.id });

      // 客户端解析：把已校验的客户端目录换算成本平台的可执行启动规格（解析失败不应触碰进程）。
      machine.enter('RESOLVE_CLIENT');
      const spec = resolveLaunchSpec(client, this.platform);
      machine.enter('START_CLIENT', { launch: publicLaunchSpec(spec) });
      const record = this.processManager.launch(spec, { runId, accountId: account.id });
      this.active.pid = record.pid;
      machine.enter('WAIT_PROCESS', { pid: record.pid }, config);
      await this.processManager.waitUntilAlive(record, 3000);
      const javaProcess = await this.processManager.waitForDescendant(record.pid, row => /(?:^|[\\/])javaw?(?:\.exe)?(?:\s|$)/i.test(row.command) && row.command.includes('com.kingdee.eas'), 15000);
      const javaRecord = this.processManager.registerOwnedPid(javaProcess.pid, { runId, accountId: account.id, command: javaProcess.command });
      this.active.pid = javaRecord.pid;
      machine.enter('WAIT_LOGIN_WINDOW', { pid: javaRecord.pid }, config);
      const window = await this.dependencies.waitForLoginWindow({
        pid: javaRecord.pid,
        title: config.ui.login_window_title,
        sessionType: environment.session.type,
        tools: environment.tools,
        timeoutMs: config.global.startup_timeout_seconds * 1000,
        pollIntervalMs: config.global.poll_interval_seconds * 1000,
        isProcessAlive: () => this.processManager.isAlive(javaRecord.pid),
        isCancelled,
        platform: this.platform
      });
      if (typeof this.platform.concealLoginWindow === 'function') {
        const conceal = await this.platform.concealLoginWindow(window, environment.tools || {}).catch(error => ({ hidden: false, code: error.code || 'WINDOW_HIDE_FAILED' }));
        machine.record('CONCEAL_LOGIN_WINDOW', { pid: javaRecord.pid, backend: conceal.backend || null, message: conceal.hidden ? '已隐藏原生登录窗口' : '原生登录窗口保持可见' });
      }
      if (environment.tools?.atspi) {
        let accessibility = null;
        try { accessibility = await this.dependencies.probeLoginControls({ pid: javaRecord.pid, title: config.ui.login_window_title }); }
        catch (error) { accessibility = { ok: false, ready: false, code: error.code || 'ACCESSIBILITY_PROBE_FAILED' }; }
        if (accessibility) {
          machine.record('PROBE_LOGIN_CONTROLS', {
            pid: javaRecord.pid,
            backend: 'atspi-readonly',
            accessibility,
            message: accessibility.ready ? 'AT-SPI 已暴露完整登录控件' : 'AT-SPI 控件树不完整，继续使用 Swing Agent'
          });
        }
      }
      // 填表四步由 Swing Agent 一次性完成，这里按状态机逐段登记，共用同一截止时间（FORM_FILL）。
      const form = { pid: javaRecord.pid, window, backend: 'java-swing-agent' };
      machine.enter('SELECT_DATACENTER', form, config);
      machine.enter('SET_USERNAME', form, config);
      machine.enter('SET_PASSWORD', form, config);
      machine.enter('SUBMIT_LOGIN', form, config);
      const automation = await this.dependencies.automateLogin({
        pid: javaRecord.pid, account, password: credential.password, spec, environment, config,
        helperJar: this.assets.helperJar, agentJar: this.assets.agentJar,
        isCancelled,
        // 验证码等待提示：不经过状态机（VERIFY_LOGIN 尚未 enter），直接走事件流通知 UI 并写日志。
        notify: payload => this.event(runId, account.id, 'VERIFY_LOGIN', 'INFO', { message: payload.message, captcha: true }),
        platform: this.platform
      });
      machine.enter('VERIFY_LOGIN', { pid: javaRecord.pid, backend: automation.backend }, config);
      this.ready.push({ runId, pid: javaRecord.pid, accountId: account.id });
      return machine.succeed({ pid: javaRecord.pid, backend: automation.backend, elapsedMs: Date.now() - startedAt, message: '自动登录成功' });
    } catch (error) {
      this.processManager.stopRun(runId);
      try {
        return finish(error);
      } catch (transitionError) {
        // 状态机拒绝收束（已是终态或迁移非法）时仍必须给调用方一个终态事件，避免运行悬挂。
        return this.event(runId, currentAccountId, 'FAILED', 'FAILED', { pid: this.active?.pid, errorCode: transitionError.code || 'UNEXPECTED_ERROR', message: transitionError.message, cause: error.code || 'UNEXPECTED_ERROR', elapsedMs: Date.now() - startedAt });
      }
    } finally {
      if (credential?.password) credential.password = null;
      this.active = null;
    }
  }

  stop() {
    const target = this.active || this.ready[this.ready.length - 1];
    if (!target) return { stopped: false, code: 'NO_ACTIVE_RUN' };
    if (this.active) this.active.cancelled = true;
    if (!target.pid) return { stopped: true, code: 'STOP_REQUESTED' };
    if (this.active) return this.processManager.stopRun(target.runId);
    const runIds = [...new Set(this.ready.map(item => item.runId))];
    const results = runIds.map(runId => this.processManager.stopRun(runId));
    this.ready = [];
    return { stopped: results.some(item => item.stopped), code: 'OWNED_PROCESSES_STOP_REQUESTED', count: results.reduce((sum, item) => sum + (item.count || 0), 0) };
  }
}

module.exports = { FoundationRunner };
