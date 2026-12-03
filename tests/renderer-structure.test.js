'use strict';

// 渲染层结构守卫（前端已恢复为“EAS 自动登录中心”0.28 台账布局）：
// index.html 只加载 web-bridge/desktop-api/run-state/app 四个 classic script，
// 业务函数与状态声明集中在 app.js。这些脚本共享全局作用域，加载顺序即依赖顺序。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');
const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(match => match[1]);
const source = name => fs.readFileSync(path.join(RENDERER, name), 'utf8');

test('渲染脚本加载顺序：边界/状态模型在前，app.js 组合与启动在最后', () => {
  assert.deepEqual(order, ['web-bridge.js', 'desktop-api.js', 'run-state.js', 'app.js']);
  for (const name of order) assert.ok(fs.existsSync(path.join(RENDERER, name)), `${name} 必须存在`);
});

test('每个渲染脚本都能独立通过语法解析', () => {
  for (const name of order) assert.doesNotThrow(() => new vm.Script(source(name), { filename: name }), name);
});

test('全局函数声明不重复（共享作用域下重复声明会静默覆盖）', () => {
  const seen = new Map();
  for (const name of order) {
    for (const [, fn] of source(name).matchAll(/^(?:async )?function ([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
      assert.equal(seen.has(fn), false, `${fn} 在 ${seen.get(fn)} 与 ${name} 重复声明`);
      seen.set(fn, name);
    }
  }
  assert.ok(seen.size > 40, '单文件 app.js 应保留全部业务函数');
});

test('app.js 承载完整业务函数面（台账双栏布局的实现）', () => {
  const app = source('app.js');
  for (const fn of ['boot', 'loadConfig', 'persistConfig', 'renderLogs', 'renderRunTimeline', 'renderClientSwitcher',
    'renderCenters', 'renderAccounts', 'updateReadiness', 'checkCredentials', 'refreshDataCenters', 'addManualDatacenter',
    'openClientManager', 'openClientEditor', 'activateClient', 'deleteCurrentClient', 'openAccountModal',
    'deleteCurrentAccount', 'runSingle', 'runBatch', 'stopRun', 'handleTaskEvent', 'probeEnvironment',
    'exportDiagnostics', 'goTo']) {
    assert.ok(app.includes(`function ${fn}`), `app.js 必须定义 ${fn}`);
  }
  assert.ok(app.includes('boot();'), 'app.js 必须触发启动');
});

test('状态声明集中在 app.js，且每个状态变量只声明一次', () => {
  const declared = new Map();
  for (const name of order) {
    for (const [, variable] of source(name).matchAll(/^(?:let|const|var) ([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
      assert.equal(declared.has(variable), false, `${variable} 在 ${declared.get(variable)} 与 ${name} 重复声明`);
      declared.set(variable, name);
    }
  }
  for (const variable of ['appConfig', 'clients', 'selectedClientId', 'accounts', 'dataCenters', 'selectedDataCenter', 'running', 'activeAccountId', 'credentialStates', 'launcherReady', 'logs']) {
    assert.equal(declared.get(variable), 'app.js', `${variable} 应在 app.js 声明`);
  }
  for (const helper of ['$', '$$', 'escapeHtml', 'now', 'uniqueStrings']) assert.equal(declared.get(helper), 'app.js', `${helper} 应在 app.js 声明`);
});

test('业务脚本不绕过 desktop-api 直接访问 preload bridge', () => {
  assert.equal(source('app.js').includes('window.easDesktop'), false, 'app.js');
});
