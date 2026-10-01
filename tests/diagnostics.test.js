const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { buildDiagnosticSnapshot, createZip } = require('../src/core/diagnostics');

test('诊断快照移除凭据与账号身份信息', () => {
  const secret = 'p@ssword-should-never-appear';
  const config = {
    global: { retry_count: 1 },
    ui: { login_window_title: '金蝶EAS Cloud系统登录' },
    active_client_id: 'client-prod',
    clients: [{ id: 'client-prod', remark: '客户A生产', client_directory: `${os.homedir()}/eas/client`, detected_version: '8.8', data_centers: ['客户A中心'] }],
    accounts: [{ id: 'zhangsan-prod', client_id: 'client-prod', username: 'zhangsan', name: '张三', data_center: '客户A中心', enabled: true, password_keyring_service: 'eascloud-rpa', password_keyring_key: 'zhangsan-prod', password: secret }]
  };
  const environment = { system: { platform: 'TestOS', architecture: 'x64', hostname: 'private-host' }, session: { type: 'x11' }, launcher: { parsed: true, configured: true, readable: true, clientId: 'client-prod' }, capabilities: [] };
  const logs = [{ account_id: 'zhangsan-prod', event: 'FAILED', message: `password=${secret}`, hostname: 'private-host' }];
  const snapshot = buildDiagnosticSnapshot({ config, environment, logs, appInfo: { version: '0.28.0' } });
  const text = JSON.stringify(snapshot);
  assert.equal(text.includes(secret), false);
  assert.equal(text.includes('zhangsan'), false);
  assert.equal(text.includes('private-host'), false);
  assert.equal(text.includes(os.homedir()), false);
  assert.equal(snapshot.config.accounts[0].id.startsWith('account-'), true);
  assert.equal(snapshot.config.accounts[0].data_center.startsWith('datacenter-'), true);
});

test('诊断包生成标准 ZIP 容器并包含清单', () => {
  const buffer = createZip({ 'manifest.json': '{"ok":true}\n', 'README.txt': 'diagnostics' }, new Date('2026-09-30T12:00:00Z'));
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  assert.equal(buffer.includes(Buffer.from('manifest.json')), true);
  assert.equal(buffer.includes(Buffer.from('README.txt')), true);
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50);
});
