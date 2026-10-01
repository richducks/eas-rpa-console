const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncDesktopIntegration } = require('../src/core/desktop-integration');

test('EAS 两个入口进入显示应用且不留在桌面', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-desktop-integration-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, 'Desktop'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Desktop', 'EASCloudClient.desktop'), 'old');
  fs.writeFileSync(path.join(home, 'Desktop', 'EASCloudSetting.desktop'), 'old');
  const result = syncDesktopIntegration({ homeDirectory: home, executable: '/usr/bin/eas-cloud-login', fallbackIcon: 'eas-cloud-login' });
  assert.equal(fs.existsSync(path.join(home, 'Desktop', 'EASCloudClient.desktop')), false);
  assert.equal(fs.existsSync(path.join(home, 'Desktop', 'EASCloudSetting.desktop')), false);
  const client = fs.readFileSync(result.clientDesktop, 'utf8');
  const setting = fs.readFileSync(result.settingDesktop, 'utf8');
  assert.match(client, /Name=金蝶 EAS Cloud/); assert.match(client, /--mode=login/);
  assert.match(setting, /Name=金蝶 EAS Cloud 配置/); assert.match(setting, /--mode=settings/);
  assert.match(fs.readFileSync(result.hiddenPackageEntry, 'utf8'), /NoDisplay=true/);
});
