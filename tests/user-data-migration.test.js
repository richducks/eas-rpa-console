const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { migrateLegacyUserData } = require('../src/core/user-data-migration');

function temporaryRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'enterprise-login-hub-migration-'));
}

test('品牌重命名后自动迁移旧用户数据且不覆盖新配置', () => {
  const root = temporaryRoot();
  const legacy = path.join(root, 'eascloud-rpa-console');
  const current = path.join(root, 'enterprise-login-hub');
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(path.join(legacy, 'config.yaml'), 'version: 1\n');
  fs.writeFileSync(path.join(legacy, 'config.yaml.bak'), 'version: 0\n');
  fs.writeFileSync(path.join(legacy, 'window-state.json'), '{"width":960}');

  const migrated = migrateLegacyUserData({ currentDirectory: current, legacyDirectories: [legacy] });
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.files.sort(), ['config.yaml', 'config.yaml.bak', 'window-state.json'].sort());
  assert.equal(fs.readFileSync(path.join(current, 'config.yaml'), 'utf8'), 'version: 1\n');

  fs.writeFileSync(path.join(current, 'config.yaml'), 'version: 2\n');
  const second = migrateLegacyUserData({ currentDirectory: current, legacyDirectories: [legacy] });
  assert.equal(second.migrated, false);
  assert.equal(second.reason, 'current-config-present');
  assert.equal(fs.readFileSync(path.join(current, 'config.yaml'), 'utf8'), 'version: 2\n');
  fs.rmSync(root, { recursive: true, force: true });
});
