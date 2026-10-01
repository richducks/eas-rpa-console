const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readEasConnectionSettings, writeEasConnectionSettings, normalizeSettings } = require('../src/core/eas-connection-settings');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-env-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const client = path.join(root, 'client');
  fs.mkdirSync(path.join(client, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(client, 'bin', 'client.sh'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(client, 'bin', 'set-client-env.sh'), [
    `EAS_HOME="${root}"`, `JAVA_HOME="${root}/clientjdk"`, 'UPDATE_SERVER=58.57.65.34:6888',
    'EAS_SERVER=tcp://58.57.65.34:11034', 'JVM_INITIAL_HEAPSIZE=64', 'JVM_MAX_HEAPSIZE=512',
    'ONDEMAND_UPDATE=true', 'ENABLE_CDN=false', 'preheatClient=false', 'HTTPS_UPDATE=false', ''
  ].join('\n'));
  return { root, client, env: path.join(client, 'bin', 'set-client-env.sh') };
}

test('读取 set-client-env.sh 的内置配置项', t => {
  const { client } = fixture(t);
  const result = readEasConnectionSettings({ client_directory: client });
  assert.equal(result.values.UPDATE_SERVER, '58.57.65.34:6888');
  assert.equal(result.values.EAS_SERVER, 'tcp://58.57.65.34:11034');
  assert.equal(result.values.JVM_MAX_HEAPSIZE, '512');
});

test('原子保存 EAS 配置并保留首次备份', t => {
  const { client, env } = fixture(t);
  const result = writeEasConnectionSettings({ client_directory: client }, {
    UPDATE_SERVER: '10.0.0.8:6888', EAS_SERVER: 'tcp://10.0.0.8:11034', JVM_INITIAL_HEAPSIZE: 128,
    JVM_MAX_HEAPSIZE: 1024, ONDEMAND_UPDATE: true, ENABLE_CDN: true, preheatClient: false, HTTPS_UPDATE: false
  });
  assert.equal(result.saved, true); assert.equal(result.changed, true);
  assert.equal(fs.existsSync(`${env}.before-login-shell.bak`), true);
  const text = fs.readFileSync(env, 'utf8');
  assert.match(text, /^UPDATE_SERVER=10\.0\.0\.8:6888$/m);
  assert.match(text, /^EAS_SERVER=tcp:\/\/10\.0\.0\.8:11034$/m);
});

test('拒绝非法端口与反向 JVM 内存范围', () => {
  assert.throws(() => normalizeSettings({ UPDATE_SERVER: 'x:99999', EAS_SERVER: 'tcp://x:1', JVM_INITIAL_HEAPSIZE: 64, JVM_MAX_HEAPSIZE: 512, ONDEMAND_UPDATE: true, ENABLE_CDN: false, preheatClient: false, HTTPS_UPDATE: false }));
  assert.throws(() => normalizeSettings({ UPDATE_SERVER: 'x:1', EAS_SERVER: 'tcp://x:1', JVM_INITIAL_HEAPSIZE: 1024, JVM_MAX_HEAPSIZE: 512, ONDEMAND_UPDATE: true, ENABLE_CDN: false, preheatClient: false, HTTPS_UPDATE: false }));
});
