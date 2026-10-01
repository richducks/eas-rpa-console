const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPlatformAdapter } = require('../src/platform');
const { settingsDesktopPath, resolveClientSettingsSpec, launchClientSettings } = require('../src/core/client-settings');

const linux = createPlatformAdapter('linux', {});

test('默认配置启动器回退到安装目录而不是桌面', () => {
  assert.equal(settingsDesktopPath('/home/tester'), '/home/tester/kingdee/EASCloudSetting.desktop');
});

function createClientRoot(prefix = 'eas-settings-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const client = path.join(root, 'client');
  fs.mkdirSync(path.join(client, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(client, 'bin', 'client.sh'), '#!/bin/sh\n');
  return { root, client };
}

test('客户端目录存在 set-url.sh 时优先使用当前客户端配置脚本', t => {
  const { root, client } = createClientRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.join(client, 'bin', 'set-url.sh');
  fs.writeFileSync(script, '#!/bin/sh\n');
  fs.chmodSync(script, 0o755);
  const spec = resolveClientSettingsSpec({ client_directory: client }, { platform: linux, desktopFile: path.join(root, 'missing.desktop') });
  assert.equal(spec.executable, script);
  assert.deepEqual(spec.args, []);
  assert.equal(spec.workingDirectory, path.dirname(script));
  assert.equal(spec.source, script);
});

test('当前客户端缺少脚本时兼容 EASCloudSetting.desktop', t => {
  const { root, client } = createClientRoot('eas-settings-desktop-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(client, 'bin');
  const script = path.join(bin, 'set-url.sh');
  fs.writeFileSync(script, '#!/bin/sh\n');
  const desktop = path.join(root, 'EASCloudSetting.desktop');
  fs.writeFileSync(desktop, `[Desktop Entry]\nType=Application\nName=EASCloud Setting\nPath=${bin}\nExec=sh set-url.sh\nTerminal=false\n`);
  fs.rmSync(script);
  const fallbackRoot = path.join(root, 'fallback-bin');
  fs.mkdirSync(fallbackRoot);
  const fallbackScript = path.join(fallbackRoot, 'set-url.sh');
  fs.writeFileSync(fallbackScript, '#!/bin/sh\n');
  fs.chmodSync(fallbackScript, 0o755);
  fs.writeFileSync(desktop, `[Desktop Entry]\nType=Application\nName=EASCloud Setting\nPath=${fallbackRoot}\nExec=sh set-url.sh\nTerminal=false\n`);
  const spec = resolveClientSettingsSpec({ client_directory: client }, { platform: linux, desktopFile: desktop });
  assert.equal(spec.executable, fallbackScript);
  assert.deepEqual(spec.args, []);
  assert.equal(spec.source, desktop);
});

test('配置工具使用参数数组启动且明确关闭 shell 模式', t => {
  const { root, client } = createClientRoot('eas-settings-launch-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.join(client, 'bin', 'set-url.sh');
  fs.writeFileSync(script, '#!/bin/sh\n');
  fs.chmodSync(script, 0o755);
  let captured = null;
  let unrefCalled = false;
  const result = launchClientSettings({ client_directory: client }, {
    platform: linux,
    spawnImpl: (executable, args, options) => {
      captured = { executable, args, options };
      return { pid: 321, unref() { unrefCalled = true; } };
    }
  });
  assert.equal(result.launched, true);
  assert.equal(result.pid, 321);
  assert.equal(captured.executable, script);
  assert.deepEqual(captured.args, []);
  assert.equal(captured.options.shell, false);
  assert.equal(captured.options.cwd, path.dirname(script));
  assert.equal(unrefCalled, true);
});
