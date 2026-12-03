const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readEasConnectionSettings, writeEasConnectionSettings, rollbackEasConnectionSettings, normalizeSettings, resolveEnvironmentFile, planChanges } = require('../src/core/eas-connection-settings');

const VALID = { UPDATE_SERVER: '10.0.0.8:6888', EAS_SERVER: 'tcp://10.0.0.8:11034', JVM_INITIAL_HEAPSIZE: 128, JVM_MAX_HEAPSIZE: 1024, ONDEMAND_UPDATE: true, ENABLE_CDN: true, preheatClient: false, HTTPS_UPDATE: false };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-env-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const client = path.join(root, 'client');
  fs.mkdirSync(path.join(client, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(client, 'bin', 'client.sh'), '#!/bin/sh\n');
  const env = path.join(client, 'bin', 'set-client-env.sh');
  fs.writeFileSync(env, [
    `EAS_HOME="${root}"`, `JAVA_HOME="${root}/clientjdk"`, 'UPDATE_SERVER=58.57.65.34:6888',
    'EAS_SERVER=tcp://58.57.65.34:11034', 'JVM_INITIAL_HEAPSIZE=64', 'JVM_MAX_HEAPSIZE=512',
    'ONDEMAND_UPDATE=true', 'ENABLE_CDN=false', 'preheatClient=false', 'HTTPS_UPDATE=false', ''
  ].join('\n'));
  fs.chmodSync(env, 0o755);
  return { root, client, env, original: fs.readFileSync(env, 'utf8') };
}

test('读取 set-client-env.sh 的内置配置项', t => {
  const { client } = fixture(t);
  const result = readEasConnectionSettings({ client_directory: client });
  assert.equal(result.values.UPDATE_SERVER, '58.57.65.34:6888');
  assert.equal(result.values.EAS_SERVER, 'tcp://58.57.65.34:11034');
  assert.equal(result.values.JVM_MAX_HEAPSIZE, '512');
});

test('原子保存：保留首次备份 + 每次带时间戳备份，权限不变，返回差异', t => {
  const { client, env, original } = fixture(t);
  const now = new Date(2026, 11, 3, 12, 30, 45);
  const result = writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => now });
  assert.equal(result.saved, true);
  assert.equal(result.changed, true);
  assert.equal(path.basename(result.backupPath), 'set-client-env.sh.bak-20261203123045');
  assert.equal(fs.existsSync(`${env}.before-login-shell.bak`), true);
  assert.equal(fs.readFileSync(result.backupPath, 'utf8'), original, '时间戳备份保存写入前内容');
  assert.equal(fs.readFileSync(`${env}.before-login-shell.bak`, 'utf8'), original);
  assert.equal(fs.statSync(env).mode & 0o777, 0o755);
  assert.equal(fs.existsSync(`${env}.tmp`), false, '临时文件不残留');
  assert.deepEqual(result.changes, [
    { key: 'UPDATE_SERVER', before: '58.57.65.34:6888', after: '10.0.0.8:6888' },
    { key: 'EAS_SERVER', before: 'tcp://58.57.65.34:11034', after: 'tcp://10.0.0.8:11034' },
    { key: 'JVM_INITIAL_HEAPSIZE', before: '64', after: '128' },
    { key: 'JVM_MAX_HEAPSIZE', before: '512', after: '1024' },
    { key: 'ENABLE_CDN', before: 'false', after: 'true' }
  ]);
  const text = fs.readFileSync(env, 'utf8');
  assert.match(text, /^UPDATE_SERVER=10\.0\.0\.8:6888$/m);
  assert.match(text, /^EAS_SERVER=tcp:\/\/10\.0\.0\.8:11034$/m);
  assert.match(text, /^EAS_HOME=/m, '非编辑字段原样保留');

  const again = writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => now });
  assert.equal(again.changed, false);
  assert.equal(again.changes.length, 0);
  assert.equal(fs.readdirSync(path.dirname(env)).filter(name => /\.bak-\d{14}/.test(name)).length, 1, '无变化不产生新备份');
});

test('同一秒内第二次写入的备份追加序号，不覆盖既有备份', t => {
  const { client, env } = fixture(t);
  const now = new Date(2026, 11, 3, 12, 30, 45);
  writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => now });
  const second = writeEasConnectionSettings({ client_directory: client }, { ...VALID, JVM_MAX_HEAPSIZE: 2048 }, { now: () => now });
  assert.equal(path.basename(second.backupPath), 'set-client-env.sh.bak-20261203123045-1');
  assert.equal(fs.existsSync(`${env}.bak-20261203123045`), true);
});

test('差异预览（dryRun）不写入、不产生备份', t => {
  const { client, env, original } = fixture(t);
  const preview = writeEasConnectionSettings({ client_directory: client }, VALID, { dryRun: true });
  assert.equal(preview.saved, false);
  assert.equal(preview.preview, true);
  assert.equal(preview.changed, true);
  assert.equal(preview.changes.length, 5);
  assert.equal(preview.changes[0].before, '58.57.65.34:6888');
  assert.equal(fs.readFileSync(env, 'utf8'), original, '预览不改文件');
  assert.deepEqual(fs.readdirSync(path.dirname(env)).sort(), ['client.sh', 'set-client-env.sh']);
  const plan = planChanges('A=1\nB="x y"\n', { A: '2', B: 'x y' });
  assert.equal(plan.updated, 'A=2\nB=x y\n');
  assert.deepEqual(plan.changes, [{ key: 'A', before: '1', after: '2' }], '仅去引号不改值不算变更');
});

test('路径限制：符号链接、系统目录、家目录根与非普通文件一律拒绝', t => {
  const { client, env, original } = fixture(t);
  const outside = path.join(path.dirname(client), 'outside.sh');
  fs.writeFileSync(outside, original);
  fs.rmSync(env);
  fs.symlinkSync(outside, env);
  assert.throws(() => resolveEnvironmentFile({ client_directory: client }), error => error.code === 'EAS_SETTINGS_PATH_DENIED' && /符号链接/.test(error.message));
  assert.throws(() => writeEasConnectionSettings({ client_directory: client }, VALID), error => error.code === 'EAS_SETTINGS_PATH_DENIED');
  assert.equal(fs.readFileSync(outside, 'utf8'), original, '链接目标未被改动');
  assert.throws(() => resolveEnvironmentFile({ client_directory: '/etc' }), error => error.code === 'EAS_SETTINGS_PATH_DENIED');
  assert.throws(() => resolveEnvironmentFile({ client_directory: os.homedir() }), error => error.code === 'EAS_SETTINGS_PATH_DENIED');
  assert.throws(() => resolveEnvironmentFile({ client_directory: '/' }), error => error.code === 'EAS_SETTINGS_PATH_DENIED');
  assert.throws(() => resolveEnvironmentFile({}), error => error.code === 'EAS_SETTINGS_CLIENT_DIRECTORY_MISSING');
  const directoryAsFile = path.join(path.dirname(client), 'dir-client');
  fs.mkdirSync(path.join(directoryAsFile, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(directoryAsFile, 'bin', 'set-client-env.sh'));
  assert.throws(() => resolveEnvironmentFile({ client_directory: directoryAsFile }), error => error.code === 'EAS_SETTINGS_PATH_DENIED');
});

test('回滚验证：写入后校验失败自动还原并报错；手动回滚从备份恢复', t => {
  const { client, env, original } = fixture(t);
  const now = new Date(2026, 11, 3, 12, 0, 0);
  assert.throws(() => writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => now, verify: () => false }), error => error.code === 'EAS_SETTINGS_ROLLED_BACK' && /回滚/.test(error.message));
  assert.equal(fs.readFileSync(env, 'utf8'), original, '校验失败后文件内容回到写入前');
  assert.equal(fs.existsSync(`${env}.tmp`), false);

  const result = writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => new Date(2026, 11, 3, 12, 5, 0) });
  assert.notEqual(fs.readFileSync(env, 'utf8'), original);
  const restored = rollbackEasConnectionSettings({ client_directory: client }, path.basename(result.backupPath));
  assert.equal(restored.restored, true);
  assert.equal(fs.readFileSync(env, 'utf8'), original);
  assert.equal(restored.values.UPDATE_SERVER, '58.57.65.34:6888');

  writeEasConnectionSettings({ client_directory: client }, VALID, { now: () => new Date(2026, 11, 3, 12, 6, 0) });
  rollbackEasConnectionSettings({ client_directory: client }, 'set-client-env.sh.before-login-shell.bak');
  assert.equal(fs.readFileSync(env, 'utf8'), original);

  for (const bad of ['../outside.sh', '/etc/passwd', 'client.sh', 'set-client-env.sh', 'set-client-env.sh.bak-x']) {
    assert.throws(() => rollbackEasConnectionSettings({ client_directory: client }, bad), error => error.code === 'EAS_SETTINGS_BACKUP_NAME_INVALID', bad);
  }
  assert.throws(() => rollbackEasConnectionSettings({ client_directory: client }, 'set-client-env.sh.bak-20200101000000'), error => error.code === 'EAS_SETTINGS_BACKUP_MISSING');
});

test('拒绝非法端口与反向 JVM 内存范围', () => {
  assert.throws(() => normalizeSettings({ UPDATE_SERVER: 'x:99999', EAS_SERVER: 'tcp://x:1', JVM_INITIAL_HEAPSIZE: 64, JVM_MAX_HEAPSIZE: 512, ONDEMAND_UPDATE: true, ENABLE_CDN: false, preheatClient: false, HTTPS_UPDATE: false }));
  assert.throws(() => normalizeSettings({ UPDATE_SERVER: 'x:1', EAS_SERVER: 'tcp://x:1', JVM_INITIAL_HEAPSIZE: 1024, JVM_MAX_HEAPSIZE: 512, ONDEMAND_UPDATE: true, ENABLE_CDN: false, preheatClient: false, HTTPS_UPDATE: false }));
});
