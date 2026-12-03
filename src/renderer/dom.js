// S2-11 拆分：DOM 查询与转义工具、toast、运行日志、运行阶段时间线渲染。
// 渲染层为无打包的 classic script：各文件共享全局作用域，加载顺序见 index.html（本文件只声明，不在加载期调用其他模块）。

/* global logs:writable, runTimeline */
/* exported $$, addLog, renderRunTimeline, toast, uniqueStrings */
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch]));
const now = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });
const uniqueStrings = values => [...new Set((values || []).map(value => String(value || '').trim()).filter(Boolean))];

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 2400);
}

function addLog(level, text) {
  logs.push([now(), level, text]);
  if (logs.length > 300) logs = logs.slice(-300);
  renderLogs();
}

function renderLogs() {
  $('#terminal').innerHTML = logs.map(([time, level, text]) => `<div class="log-line"><span class="time">${escapeHtml(time)}</span> <span class="${level.toLowerCase()}">[${escapeHtml(level)}]</span> ${escapeHtml(text)}</div>`).join('') || '<div class="log-line">本次会话暂无日志。</div>';
  $('#terminal').scrollTop = $('#terminal').scrollHeight;
}

function renderRunTimeline() {
  const snapshot = runTimeline.snapshot();
  const rows = snapshot.recentEvents.slice(-16);
  const summary = $('#run-timeline-summary');
  const timeline = $('#run-timeline');
  const mini = $('#workspace-timeline');
  if (!rows.length) {
    if (summary) summary.textContent = '还没有运行记录。开始一次登录后，这里会显示实际执行阶段。';
    if (timeline) timeline.innerHTML = '<div class="timeline-empty">暂无运行阶段</div>';
    if (mini) mini.innerHTML = '<div class="empty-mini">登录完成后显示最近运行阶段</div>';
    return;
  }
  const statusLabel = { RUNNING: '正在执行', SUCCESS: '登录成功', FAILED: '登录失败', STOPPED: '已停止' }[snapshot.status] || snapshot.status;
  const attemptText = snapshot.attempt && snapshot.maxAttempts ? ` · 尝试 ${snapshot.attempt}/${snapshot.maxAttempts}` : '';
  if (summary) summary.textContent = `${statusLabel}${attemptText} · 最近 ${rows.length} 个阶段事件`;
  const html = rows.map(event => {
    const statusClass = String(event.status || 'RUNNING').toLowerCase();
    const attempt = event.attempt && event.maxAttempts ? `尝试 ${event.attempt}/${event.maxAttempts}` : '';
    const details = [event.message, event.errorCode, event.backend].filter(Boolean).join(' · ');
    const time = event.timestamp ? new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour12: false }) : '';
    return `<div class="timeline-row ${escapeHtml(statusClass)}"><span class="timeline-dot"></span><div class="timeline-copy"><strong>${escapeHtml(event.label || event.stage)}</strong><small>${escapeHtml(details || event.group || '运行阶段')}</small></div><span class="timeline-meta">${escapeHtml([attempt, time].filter(Boolean).join(' · '))}</span></div>`;
  }).join('');
  if (timeline) timeline.innerHTML = html;
  if (mini) mini.innerHTML = rows.slice(-4).map(event => `<div class="session-detail-list"><div><span>${escapeHtml(event.label || event.stage)}</span><b>${escapeHtml(event.status || '')}</b></div></div>`).join('');
}
