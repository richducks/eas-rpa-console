const test = require('node:test');
const assert = require('node:assert/strict');
const { hardenWebContents } = require('../src/core/ipc/hardening');

const ENTRY = 'file:///app/src/renderer/index.html';

function fakeWebContents() {
  const listeners = new Map();
  return {
    openHandler: null,
    setWindowOpenHandler(handler) { this.openHandler = handler; },
    on(name, listener) { listeners.set(name, listener); },
    emit(name, event, ...rest) { return listeners.get(name)?.(event, ...rest); }
  };
}

test('所有新窗口请求一律拒绝', () => {
  const contents = fakeWebContents();
  hardenWebContents(contents, { expectedUrl: ENTRY });
  assert.deepEqual(contents.openHandler({ url: 'https://example.com' }), { action: 'deny' });
  assert.deepEqual(contents.openHandler({ url: `${ENTRY}#x` }), { action: 'deny' });
});

test('离开入口页的导航与重定向被阻止，入口页自身的片段导航放行', () => {
  const contents = fakeWebContents();
  hardenWebContents(contents, { expectedUrl: ENTRY });
  const blocked = { prevented: false, preventDefault() { this.prevented = true; } };
  contents.emit('will-navigate', blocked, 'https://example.com/');
  contents.emit('will-redirect', blocked, 'file:///app/other.html');
  assert.equal(blocked.prevented, true);
  const allowed = { prevented: false, preventDefault() { this.prevented = true; } };
  contents.emit('will-navigate', allowed, `${ENTRY}#settings`);
  assert.equal(allowed.prevented, false);
});

test('<webview> 一律禁止附加', () => {
  const contents = fakeWebContents();
  hardenWebContents(contents, { expectedUrl: ENTRY });
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  contents.emit('will-attach-webview', event);
  assert.equal(event.prevented, true);
});
