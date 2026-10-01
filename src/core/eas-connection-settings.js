const fs = require('fs');
const path = require('path');
const { resolveClientDirectory } = require('./launcher');

const EDITABLE_FIELDS = Object.freeze([
  'UPDATE_SERVER',
  'EAS_SERVER',
  'JVM_INITIAL_HEAPSIZE',
  'JVM_MAX_HEAPSIZE',
  'ONDEMAND_UPDATE',
  'ENABLE_CDN',
  'preheatClient',
  'HTTPS_UPDATE'
]);

const BOOLEAN_FIELDS = new Set(['ONDEMAND_UPDATE', 'ENABLE_CDN', 'preheatClient', 'HTTPS_UPDATE']);
const HEAP_FIELDS = new Set(['JVM_INITIAL_HEAPSIZE', 'JVM_MAX_HEAPSIZE']);

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function resolveEnvironmentFile(client) {
  const clientDirectory = resolveClientDirectory(client, client?.working_directory || process.cwd());
  if (!clientDirectory) throw failure('当前客户端没有可用安装目录', 'EAS_SETTINGS_CLIENT_DIRECTORY_MISSING');
  const filePath = path.join(clientDirectory, 'bin', 'set-client-env.sh');
  if (!fs.existsSync(filePath)) throw failure('没有找到 set-client-env.sh', 'EAS_SETTINGS_FILE_MISSING');
  return filePath;
}

function unquote(value) {
  const trimmed = String(value || '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) return trimmed.slice(1, -1);
  return trimmed;
}

function parseAssignments(content) {
  const values = {};
  for (const line of String(content || '').split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match) values[match[1]] = unquote(match[2]);
  }
  return values;
}

function readEasConnectionSettings(client) {
  const filePath = resolveEnvironmentFile(client);
  const content = fs.readFileSync(filePath, 'utf8');
  const values = parseAssignments(content);
  return {
    filePath,
    easHome: values.EAS_HOME || null,
    javaHome: values.JAVA_HOME || null,
    values: Object.fromEntries(EDITABLE_FIELDS.map(key => [key, values[key] ?? '']))
  };
}

function normalizeBoolean(value, key) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const normalized = String(value || '').trim().toLowerCase();
  if (!['true', 'false'].includes(normalized)) throw failure(`${key} 必须为 true 或 false`, 'EAS_SETTINGS_INVALID_BOOLEAN');
  return normalized;
}

function validateHostPort(value, key) {
  const text = String(value || '').trim();
  if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(text)) throw failure(`${key} 必须为 主机:端口`, 'EAS_SETTINGS_INVALID_ENDPOINT');
  const port = Number(text.split(':').pop());
  if (port < 1 || port > 65535) throw failure(`${key} 端口无效`, 'EAS_SETTINGS_INVALID_ENDPOINT');
  return text;
}

function normalizeSettings(input = {}) {
  const normalized = {};
  for (const key of EDITABLE_FIELDS) {
    const raw = input[key];
    if (BOOLEAN_FIELDS.has(key)) normalized[key] = normalizeBoolean(raw, key);
    else if (HEAP_FIELDS.has(key)) {
      const number = Number(raw);
      if (!Number.isInteger(number) || number < 16 || number > 32768) throw failure(`${key} 必须为 16 到 32768 的整数`, 'EAS_SETTINGS_INVALID_HEAP');
      normalized[key] = String(number);
    } else if (key === 'UPDATE_SERVER') normalized[key] = validateHostPort(raw, key);
    else if (key === 'EAS_SERVER') {
      const text = String(raw || '').trim();
      const match = text.match(/^tcp:\/\/(.+)$/i);
      if (!match) throw failure('EAS_SERVER 必须使用 tcp://主机:端口', 'EAS_SETTINGS_INVALID_ENDPOINT');
      normalized[key] = `tcp://${validateHostPort(match[1], key)}`;
    }
  }
  if (Number(normalized.JVM_INITIAL_HEAPSIZE) > Number(normalized.JVM_MAX_HEAPSIZE)) throw failure('初始内存不能大于最大内存', 'EAS_SETTINGS_INVALID_HEAP_RANGE');
  return normalized;
}

function writeEasConnectionSettings(client, input) {
  const filePath = resolveEnvironmentFile(client);
  const values = normalizeSettings(input);
  const source = fs.readFileSync(filePath, 'utf8');
  let updated = source;
  for (const [key, value] of Object.entries(values)) {
    const pattern = new RegExp(`^${key}=.*$`, 'm');
    if (!pattern.test(updated)) throw failure(`配置文件缺少 ${key}`, 'EAS_SETTINGS_FIELD_MISSING');
    updated = updated.replace(pattern, `${key}=${value}`);
  }
  if (updated === source) return { saved: true, changed: false, filePath, values };
  const backupPath = `${filePath}.before-login-shell.bak`;
  if (!fs.existsSync(backupPath)) fs.copyFileSync(filePath, backupPath);
  const temporary = `${filePath}.tmp`;
  const mode = fs.statSync(filePath).mode;
  fs.writeFileSync(temporary, updated, { mode });
  fs.renameSync(temporary, filePath);
  return { saved: true, changed: true, filePath, backupPath, values };
}

module.exports = { EDITABLE_FIELDS, parseAssignments, readEasConnectionSettings, writeEasConnectionSettings, normalizeSettings, resolveEnvironmentFile };
