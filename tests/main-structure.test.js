const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CHANNELS } = require('../src/core/ipc/contract');

const SRC = path.join(__dirname, '..', 'src');
const MAIN_DIR = path.join(SRC, 'main');
const read = file => fs.readFileSync(file, 'utf8');
const mainModules = fs.readdirSync(MAIN_DIR).filter(name => name.endsWith('.js')).sort().map(name => path.join(MAIN_DIR, name));
const mainSource = read(path.join(SRC, 'main.js'));
const mainLayer = [mainSource, ...mainModules.map(read)].join('\n');
const relativeRequires = source => [...source.matchAll(/require\('(\.[^']+)'\)/g)].map(match => match[1]);
const walk = directory => fs.readdirSync(directory, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);

test('main.js 是薄组合根：不含窗口创建、处理器注册与业务依赖构造', () => {
  const forbidden = ['new BrowserWindow(', 'handle(', 'dialog.', 'screen.', 'registerIpc(', 'migrateLegacyUserData(', 'new FoundationRunner(', 'syncDesktopIntegration(', 'new ConfigStore(', 'StructuredLogger', 'ipcMain'];
  for (const snippet of forbidden) assert.ok(!mainSource.includes(snippet), `main.js 不应包含 ${snippet}`);
  const required = ["app.setPath('userData'", '--mode=', 'context = startApplication(', 'registerLifecycle(', 'openMainWindow()'];
  for (const snippet of required) assert.ok(mainSource.includes(snippet), `main.js 应包含 ${snippet}`);
  assert.ok(mainSource.trimEnd().split('\n').length <= 45, 'main.js 应保持为薄组合根（≤ 45 行）');
});

test('主进程层对契约的每个通道恰好注册一次，且没有契约外通道', () => {
  const registered = [...mainLayer.matchAll(/\bhandle\('([a-z-]+:[a-z-]+)'/g)].map(match => match[1]);
  assert.deepEqual([...new Set(registered)].sort(), Object.keys(CHANNELS).sort());
  assert.equal(registered.length, Object.keys(CHANNELS).length, `存在重复注册：${registered.filter((channel, index) => registered.indexOf(channel) !== index).join(', ')}`);
});

test('主进程层模块不直接读取 process.platform；core/platform 不反向依赖主进程层', () => {
  for (const file of mainModules) assert.ok(!/process\.platform/.test(read(file)), `${path.basename(file)} 不得直接读 process.platform（R1）`);
  for (const file of [...walk(path.join(SRC, 'core')), ...walk(path.join(SRC, 'platform'))]) {
    for (const spec of relativeRequires(read(file))) {
      assert.ok(!/(^|\/)main(\/|$)/.test(path.relative(SRC, path.resolve(path.dirname(file), spec))), `${path.relative(SRC, file)} 不得依赖主进程组合层`);
    }
  }
});

test('主进程层相对引用全部可解析，窗口状态模块不依赖 electron', () => {
  for (const file of [path.join(SRC, 'main.js'), ...mainModules]) {
    for (const spec of relativeRequires(read(file))) {
      const target = path.resolve(path.dirname(file), spec);
      assert.ok(fs.existsSync(target) || fs.existsSync(`${target}.js`), `${path.relative(SRC, file)} → ${spec} 不存在`);
    }
  }
  for (const spec of relativeRequires(read(path.join(MAIN_DIR, 'window-state.js')))) assert.ok(spec !== 'electron' && !spec.endsWith('electron'), 'window-state.js 必须保持纯文件逻辑');
});

test('窗口创建后仍先登记可信来源再加固，处理器注册先于窗口创建', () => {
  const windowSource = read(path.join(MAIN_DIR, 'window.js'));
  const trust = windowSource.indexOf('senderPolicy.trust(win.webContents)');
  const harden = windowSource.indexOf('hardenWebContents(win.webContents');
  const load = windowSource.indexOf('win.loadFile(');
  assert.ok(trust > 0 && harden > trust && load > harden, '顺序应为 trust → harden → loadFile');
  assert.ok(!/will-navigate|setWindowOpenHandler/.test(mainSource), '导航/新窗口加固只能存在于 core/ipc/hardening');
});
