const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { redact, redactString } = require('../src/core/redaction');
const { StructuredLogger } = require('../src/core/logger');
const { buildDiagnosticSnapshot, writeDiagnosticBundle } = require('../src/core/diagnostics');

test('递归脱敏敏感字段与字符串；用户名、主机名、数据中心标识同样被覆盖', () => {
  const result = redact({ password: 'plain', nested: { token: 'abc', message: 'secret=hidden' }, username: 'zhangsan', hostname: 'private-host', data_center: '客户A中心', account_id: 'keep-id' });
  assert.equal(result.password, '[REDACTED]');
  assert.equal(result.nested.token, '[REDACTED]');
  assert.equal(result.nested.message, 'secret=[REDACTED]');
  assert.equal(result.username, '[REDACTED]');
  assert.equal(result.hostname, '[REDACTED]');
  assert.equal(result.data_center, '[REDACTED]');
  assert.equal(result.account_id, 'keep-id');
  const extended = redact({ Authorization: 'Bearer x', api_key: 'k', private_key: 'p', cookie: 'c', userName: 'u', dataCenter: 'd', passwd: 'w' });
  for (const key of Object.keys(extended)) assert.equal(extended[key], '[REDACTED]', key);
  assert.equal(redact({ password_keyring_service: 'eascloud-rpa' }).password_keyring_service, '[REDACTED]');
  assert.equal(redact({ keyring_backend: 'keytar' }).keyring_backend, 'keytar');
});

test('字符串脱敏：路径中的用户目录、home、URL/JDBC 内嵌凭据', () => {
  const home = os.homedir();
  const text = `启动 ${home}/eas/client 失败 C:\\Users\\zhangsan\\eas 与 /home/lisi/x /Users/wangwu/y ` +
    `连接 jdbc:oracle:thin:eas_user/pw123@//10.0.0.9:1521/orcl 与 https://admin:pw456@host.example.com/x 和 token=abc123`;
  const out = redactString(text, home);
  assert.equal(out.includes(home), false);
  for (const leak of ['zhangsan', 'lisi', 'wangwu', 'pw123', 'pw456', 'abc123', 'eas_user', 'admin']) assert.equal(out.includes(leak), false, leak);
  assert.match(out, /~\/eas\/client/);
  assert.match(out, /C:\\Users\\\[USER\]\\eas/);
  assert.match(out, /jdbc:oracle:thin:\[REDACTED\]@\/\/10\.0\.0\.9:1521\/orcl/);
  assert.match(out, /https:\/\/\[REDACTED\]@host\.example\.com\/x/);
  assert.equal(redactString('plain text /usr/bin/java -cp x.jar', home), 'plain text /usr/bin/java -cp x.jar');
  assert.equal(redactString('root home should not be mangled', '/'), 'root home should not be mangled');
});

test('StructuredLogger 写入与回读都经脱敏，用户名/主机名/路径不出现在日志文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-rpa-log-'));
  try {
    const logger = new StructuredLogger(dir);
    const entry = logger.write('INFO', 'TEST_EVENT', { run_id: 'r1', account_id: 'acct-1', username: 'zhangsan', hostname: 'private-host', data_center: '客户A中心', message: `启动 ${os.homedir()}/eas 失败 token=abc123`, details: { password: 'p@ss', nested: { path: '/home/lisi/eas' } } });
    assert.equal(entry.username, '[REDACTED]');
    assert.equal(entry.hostname, '[REDACTED]');
    assert.equal(entry.data_center, '[REDACTED]');
    assert.equal(entry.details.password, '[REDACTED]');
    assert.equal(entry.details.nested.path, '/home/[USER]/eas');
    const raw = fs.readFileSync(logger.filePath, 'utf8');
    for (const secret of ['zhangsan', 'private-host', '客户A中心', 'p@ss', os.homedir(), 'lisi', 'abc123']) assert.equal(raw.includes(secret), false, `日志文件不应包含 ${secret}`);
    const recent = logger.readRecent();
    assert.equal(recent.length, 1);
    assert.equal(recent[0].account_id, 'acct-1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// createZip 使用 stored 方式（无压缩），测试侧按本地文件头解析即可还原条目。
function readZipEntries(buffer) {
  const entries = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extraLength;
    entries[name] = buffer.toString('utf8', start, start + size);
    offset = start + size;
  }
  return entries;
}

test('导出诊断包：解包后每个条目都不含密码、用户名、主机名、路径、账号/客户端/数据中心原始标识', () => {
  const secret = 'p@ssword-should-never-appear';
  const config = {
    global: { retry_count: 1 },
    ui: { login_window_title: '金蝶EAS Cloud系统登录' },
    active_client_id: 'client-prod',
    clients: [{ id: 'client-prod', client_directory: `${os.homedir()}/eas/client`, detected_version: '8.8', data_centers: ['客户A中心', '客户B中心'] }],
    accounts: [
      { id: 'zhangsan-prod', client_id: 'client-prod', username: 'zhangsan', name: '张三', data_center: '客户A中心', enabled: true, password_keyring_service: 'eascloud-rpa', password_keyring_key: 'zhangsan-prod', password: secret },
      { id: 'lisi-prod', client_id: 'client-prod', username: 'lisi', data_center: '客户B中心', enabled: false }
    ]
  };
  const environment = { system: { platform: 'TestOS', architecture: 'x64', hostname: 'private-host' }, session: { type: 'x11' }, launcher: { parsed: true, configured: true, readable: true, clientId: 'client-prod', source: `${os.homedir()}/eas/client.sh` }, capabilities: [] };
  const logs = [{ account_id: 'zhangsan-prod', event: 'FAILED', message: `password=${secret}`, hostname: 'private-host', username: 'zhangsan', data_center: '客户A中心', client_id: 'client-prod' }];
  const snapshot = buildDiagnosticSnapshot({ config, environment, logs, appInfo: { version: '0.28.0' } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-rpa-diag-'));
  try {
    const target = path.join(dir, 'diag.zip');
    const written = writeDiagnosticBundle(target, snapshot);
    assert.equal(fs.statSync(target).size, written.bytes);
    const entries = readZipEntries(fs.readFileSync(target));
    assert.deepEqual(Object.keys(entries).sort(), ['README.txt', 'config.json', 'environment.json', 'manifest.json', 'recent-logs.json']);
    const joined = Object.values(entries).join('\n');
    for (const sensitive of [secret, 'zhangsan', 'lisi', '张三', 'private-host', os.homedir(), 'client-prod', 'zhangsan-prod', 'lisi-prod', '客户A中心', '客户B中心', 'eascloud-rpa']) {
      assert.equal(joined.includes(sensitive), false, `导出包不应包含 ${sensitive}`);
    }
    const configEntry = JSON.parse(entries['config.json']);
    assert.match(configEntry.active_client_id, /^client-\d+$/);
    assert.equal(configEntry.accounts.length, 2);
    assert.equal(configEntry.accounts[0].credential_reference_configured, true);
    assert.equal(configEntry.accounts[0].enabled, true);
    assert.match(JSON.parse(entries['recent-logs.json'])[0].account_id, /^account-\d+$/);
    assert.equal(JSON.parse(entries['environment.json']).system.hostname, '[REDACTED]');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
