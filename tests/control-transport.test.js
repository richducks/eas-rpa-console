const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  KEY_BYTES, IV_BYTES, TAG_BYTES, KEY_ENVIRONMENT_VARIABLE,
  generateKey, encryptControl, decryptControl, sealControl
} = require('../src/automation/control-transport');

const PASSWORD = 'P@ssw0rd-生产密码';
const LINES = ['LOGIN', Buffer.from('/tmp/r.txt').toString('base64'), Buffer.from('生产中心').toString('base64'), Buffer.from('alice').toString('base64'), Buffer.from(PASSWORD).toString('base64')];

test('加密与解密往返后指令行保持一致（含 CJK）', () => {
  const key = generateKey();
  assert.equal(key.length, KEY_BYTES);
  const payload = decryptControl(key, encryptControl(key, LINES.join('\n')));
  assert.deepEqual(payload.split('\n'), LINES);
});

test('密文文件不包含密码明文或其 Base64 编码，布局为 [IV][密文][GCM 标签]', () => {
  const key = generateKey();
  const blob = encryptControl(key, LINES.join('\n'));
  const raw = blob.toString('latin1');
  assert.equal(blob.length, IV_BYTES + Buffer.byteLength(LINES.join('\n'), 'utf8') + TAG_BYTES);
  assert.equal(raw.includes(PASSWORD), false);
  assert.equal(raw.includes(Buffer.from(PASSWORD).toString('base64')), false);
  assert.equal(raw.includes('LOGIN'), false);
  assert.equal(raw.includes(key.toString('hex')), false);
});

test('密文被篡改或密钥不匹配时解密失败', () => {
  const key = generateKey();
  const blob = encryptControl(key, LINES.join('\n'));
  const tampered = Buffer.from(blob);
  tampered[IV_BYTES + 3] ^= 0x01;
  assert.throws(() => decryptControl(key, tampered));
  assert.throws(() => decryptControl(generateKey(), blob));
  assert.throws(() => decryptControl(key, Buffer.alloc(IV_BYTES + TAG_BYTES - 1)));
});

test('sealControl 把密文以 0600 写入私有目录，密钥只经环境变量返回', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-rpa-control-test-'));
  try {
    const { controlPath, environment } = sealControl(directory, LINES);
    assert.deepEqual(Object.keys(environment), [KEY_ENVIRONMENT_VARIABLE]);
    assert.match(environment[KEY_ENVIRONMENT_VARIABLE], /^[0-9a-f]{64}$/);
    const blob = fs.readFileSync(controlPath);
    assert.equal(blob.toString('latin1').includes(PASSWORD), false);
    assert.equal(blob.toString('latin1').includes(environment[KEY_ENVIRONMENT_VARIABLE]), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(controlPath).mode & 0o777, 0o600);
    assert.deepEqual(decryptControl(Buffer.from(environment[KEY_ENVIRONMENT_VARIABLE], 'hex'), blob).split('\n'), LINES);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
