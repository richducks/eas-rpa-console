const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT, windowStatePath, loadWindowState, saveWindowState } = require('../src/main/window-state');

const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }, { workArea: { x: 1920, y: 0, width: 1280, height: 1024 } }];
const temporaryRoot = t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-window-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

test('窗口状态文件固定在 userData 根目录，最小尺寸常量与窗口约束一致', () => {
  assert.equal(windowStatePath('/tmp/user-data'), path.join('/tmp', 'user-data', 'window-state.json'));
  assert.equal(MIN_WINDOW_WIDTH, 420);
  assert.equal(MIN_WINDOW_HEIGHT, 420);
});

test('读取：文件缺失、损坏、字段非法、完全落在屏幕外均回退 null', t => {
  const file = path.join(temporaryRoot(t), 'window-state.json');
  assert.equal(loadWindowState({ file, displays }), null);
  fs.writeFileSync(file, '{not json');
  assert.equal(loadWindowState({ file, displays }), null);
  fs.writeFileSync(file, JSON.stringify({ x: 'a', y: 0, width: 800, height: 600 }));
  assert.equal(loadWindowState({ file, displays }), null);
  fs.writeFileSync(file, JSON.stringify({ x: 99999, y: 99999, width: 800, height: 600 }));
  assert.equal(loadWindowState({ file, displays }), null);
});

test('读取：位置钳制到所在显示器工作区，尺寸不低于最小值、不超过工作区，maximized 严格布尔', t => {
  const file = path.join(temporaryRoot(t), 'window-state.json');
  fs.writeFileSync(file, JSON.stringify({ x: 1900, y: -200, width: 800, height: 600, maximized: 'yes' }));
  assert.deepEqual(loadWindowState({ file, displays }), { x: 1120, y: 0, width: 800, height: 600, maximized: false });
  fs.writeFileSync(file, JSON.stringify({ x: 0, y: 0, width: 10, height: 100, maximized: true }));
  assert.deepEqual(loadWindowState({ file, displays }), { x: 0, y: 0, width: 420, height: 420, maximized: true });
  // 负高度与屏幕无交集，按屏幕外处理（与拆分前行为一致）
  fs.writeFileSync(file, JSON.stringify({ x: 0, y: 0, width: 800, height: -5 }));
  assert.equal(loadWindowState({ file, displays }), null);
  fs.writeFileSync(file, JSON.stringify({ x: 0, y: 0, width: 1180, height: 760 }));
  assert.deepEqual(loadWindowState({ file, displays: [{ workArea: { x: 0, y: 0, width: 1000, height: 700 } }] }), { x: 0, y: 0, width: 1000, height: 700, maximized: false });
});

test('保存：自动建父目录、原子覆盖、0600 权限、不残留临时文件；快照异常只记录不抛出', t => {
  const file = path.join(temporaryRoot(t), 'nested', 'window-state.json');
  saveWindowState({ file, snapshot: () => ({ x: 1, y: 2, width: 1180, height: 760, maximized: false }) });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 1, y: 2, width: 1180, height: 760, maximized: false });
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  saveWindowState({ file, snapshot: () => ({ x: 5, y: 6, width: 420, height: 420, maximized: true }) });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 5, y: 6, width: 420, height: 420, maximized: true });

  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    saveWindowState({ file, snapshot: () => { throw new Error('window destroyed'); } });
  } finally { console.error = original; }
  assert.equal(errors.length, 1);
  assert.equal(errors[0][0], 'Failed to save window state');
  assert.equal(errors[0][1].message, 'window destroyed');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 5, y: 6, width: 420, height: 420, maximized: true });
});
