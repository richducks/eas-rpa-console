(function initializeRunState() {
  const stages = {
    VALIDATE_CONFIG: ['检查配置', '准备'],
    VALIDATE_CREDENTIAL: ['检查密码', '准备'],
    DISCOVER_ENV: ['检查环境', '准备'],
    RESOLVE_CLIENT: ['解析客户端', '准备'],
    START_CLIENT: ['启动 EAS', '启动'],
    WAIT_PROCESS: ['等待客户端', '启动'],
    WAIT_LOGIN_WINDOW: ['等待登录窗口', '启动'],
    PROBE_LOGIN_CONTROLS: ['检查登录控件', '诊断'],
    SELECT_DATACENTER: ['选择数据中心', '填写'],
    SET_USERNAME: ['填写用户名', '填写'],
    SET_PASSWORD: ['填写密码', '填写'],
    SUBMIT_LOGIN: ['提交登录', '提交'],
    VERIFY_LOGIN: ['确认登录', '验证'],
    SUCCESS: ['登录成功', '完成'],
    FAILED: ['登录失败', '完成'],
    STOPPED: ['已停止', '完成']
  };

  class RunTimeline {
    constructor(limit = 80) {
      this.limit = limit;
      this.events = [];
      this.runs = new Map();
      this.currentRunId = null;
    }

    record(input) {
      const event = { ...input };
      const runId = event.runId || 'unknown';
      if (!this.runs.has(runId)) this.runs.set(runId, { runId, status: 'RUNNING', startedAt: event.timestamp, events: [] });
      const run = this.runs.get(runId);
      const previous = run.events[run.events.length - 1];
      if (previous && previous.status === 'RUNNING' && previous.stage !== event.stage) previous.status = 'COMPLETE';
      const metadata = stages[event.stage] || [event.stage, '运行'];
      const row = { ...event, label: metadata[0], group: metadata[1] };
      run.events.push(row);
      run.status = ['SUCCESS', 'FAILED', 'STOPPED'].includes(event.status) ? event.status : 'RUNNING';
      run.finishedAt = run.status === 'RUNNING' ? null : event.timestamp;
      this.currentRunId = runId;
      this.events.push(row);
      if (this.events.length > this.limit) this.events = this.events.slice(-this.limit);
      while (this.runs.size > 6) this.runs.delete(this.runs.keys().next().value);
      return this.snapshot();
    }

    snapshot() {
      const current = this.runs.get(this.currentRunId) || null;
      return {
        currentRunId: this.currentRunId,
        status: current?.status || 'IDLE',
        attempt: current?.events[current.events.length - 1]?.attempt || null,
        maxAttempts: current?.events[current.events.length - 1]?.maxAttempts || null,
        events: current ? current.events.map(event => ({ ...event })) : [],
        recentEvents: this.events.map(event => ({ ...event }))
      };
    }

    clear() {
      this.events = [];
      this.runs.clear();
      this.currentRunId = null;
    }
  }

  window.easApp = window.easApp || {};
  window.easApp.runState = new RunTimeline();
  window.easApp.stageLabels = Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, value[0]]));
})();
