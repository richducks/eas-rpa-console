const fs = require('fs');
const os = require('os');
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

// S2-07 配置保护：只允许写入已登记客户端目录下的 bin/set-client-env.sh；系统目录、家目录根、符号链接一律拒绝。
const ENVIRONMENT_FILE_NAME = 'set-client-env.sh';
const FIRST_BACKUP_SUFFIX = '.before-login-shell.bak';
const TIMESTAMPED_BACKUP_PATTERN = /^set-client-env\.sh\.bak-\d{14}(?:-\d+)?$/;
// 系统目录一律拒绝（Windows 路径在运行时按 path.sep 拼接，避免核心层出现平台字面量）。
const DENIED_DIRECTORIES = new Set(['/', '/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/root', '/run', '/sbin', '/sys', '/usr', '/var', ...['Windows', 'Program Files', 'Program Files (x86)'].map(name => `C:${path.sep}${name}`)]);

function failure(message, code) {
  return Object.assign(new Error(message), { code });
}

function resolveEnvironmentFile(client) {
  const clientDirectory = resolveClientDirectory(client, process.cwd());
  if (!clientDirectory) throw failure('当前客户端没有可用安装目录', 'EAS_SETTINGS_CLIENT_DIRECTORY_MISSING');
  const normalizedDirectory = path.resolve(clientDirectory);
  if (normalizedDirectory === path.parse(normalizedDirectory).root
    || DENIED_DIRECTORIES.has(normalizedDirectory)
    || normalizedDirectory === path.resolve(os.homedir())) {
    throw failure('客户端目录不允许作为写入目标', 'EAS_SETTINGS_PATH_DENIED');
  }
  const filePath = path.join(normalizedDirectory, 'bin', ENVIRONMENT_FILE_NAME);
  let stat;
  try { stat = fs.lstatSync(filePath); } catch { throw failure(`没有找到 ${ENVIRONMENT_FILE_NAME}`, 'EAS_SETTINGS_FILE_MISSING'); }
  // 符号链接可把写入重定向到任意位置，这里只接受普通文件。
  if (stat.isSymbolicLink() || !stat.isFile()) throw failure(`${ENVIRONMENT_FILE_NAME} 必须是普通文件（不接受符号链接）`, 'EAS_SETTINGS_PATH_DENIED');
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

// 差异预览：只替换已存在的赋值行，返回变更列表（键 / 原值 / 新值）。
function planChanges(source, values) {
  const current = parseAssignments(source);
  let updated = source;
  const changes = [];
  for (const [key, value] of Object.entries(values)) {
    const pattern = new RegExp(`^${key}=.*$`, 'm');
    if (!pattern.test(updated)) throw failure(`配置文件缺少 ${key}`, 'EAS_SETTINGS_FIELD_MISSING');
    updated = updated.replace(pattern, `${key}=${value}`);
    if (current[key] !== value) changes.push({ key, before: current[key] ?? '', after: value });
  }
  return { updated, changes };
}

function timestamp(now) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

// 同一秒内多次写入时追加序号，绝不覆盖既有备份。
function allocateBackupPath(filePath, now) {
  const base = `${filePath}.bak-${timestamp(now)}`;
  let candidate = base;
  for (let index = 1; fs.existsSync(candidate); index += 1) candidate = `${base}-${index}`;
  return candidate;
}

function atomicWrite(filePath, content, mode) {
  const temporary = `${filePath}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { mode });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch { /* 临时文件尚未创建 */ }
    throw error;
  }
}

function verifyWritten(filePath, values) {
  const written = parseAssignments(fs.readFileSync(filePath, 'utf8'));
  return Object.entries(values).every(([key, value]) => written[key] === value);
}

function writeEasConnectionSettings(client, input, { dryRun = false, now = () => new Date(), verify = verifyWritten } = {}) {
  const filePath = resolveEnvironmentFile(client);
  const values = normalizeSettings(input);
  const source = fs.readFileSync(filePath, 'utf8');
  const { updated, changes } = planChanges(source, values);
  if (dryRun) return { saved: false, preview: true, changed: changes.length > 0, filePath, changes, values };
  if (updated === source) return { saved: true, changed: false, filePath, values, changes: [] };

  // 每次写入前都留带时间戳的备份；首次写入的原始版本另外保留在 .before-login-shell.bak。
  const mode = fs.statSync(filePath).mode;
  const backupPath = allocateBackupPath(filePath, now());
  fs.copyFileSync(filePath, backupPath);
  const firstBackupPath = `${filePath}${FIRST_BACKUP_SUFFIX}`;
  if (!fs.existsSync(firstBackupPath)) fs.copyFileSync(filePath, firstBackupPath);
  atomicWrite(filePath, updated, mode);

  // 回滚验证：读回校验失败则用刚才的备份原子还原，并向调用方报错。
  if (!verify(filePath, values)) {
    atomicWrite(filePath, fs.readFileSync(backupPath, 'utf8'), mode);
    throw failure('写入后校验失败，已回滚到写入前内容', 'EAS_SETTINGS_ROLLED_BACK');
  }
  return { saved: true, changed: true, filePath, backupPath, firstBackupPath: fs.existsSync(firstBackupPath) ? firstBackupPath : null, changes, values };
}

// 手动回滚：只接受同目录下本模块生成的备份文件名。
function rollbackEasConnectionSettings(client, backupName) {
  const filePath = resolveEnvironmentFile(client);
  if (backupName !== `${ENVIRONMENT_FILE_NAME}${FIRST_BACKUP_SUFFIX}` && !TIMESTAMPED_BACKUP_PATTERN.test(backupName)) throw failure('备份文件名不符合规则', 'EAS_SETTINGS_BACKUP_NAME_INVALID');
  const backupPath = path.join(path.dirname(filePath), backupName);
  let stat;
  try { stat = fs.lstatSync(backupPath); } catch { throw failure('备份文件不存在', 'EAS_SETTINGS_BACKUP_MISSING'); }
  if (stat.isSymbolicLink() || !stat.isFile()) throw failure('备份必须是普通文件', 'EAS_SETTINGS_BACKUP_INVALID');
  const content = fs.readFileSync(backupPath, 'utf8');
  const mode = fs.statSync(filePath).mode;
  atomicWrite(filePath, content, mode);
  if (fs.readFileSync(filePath, 'utf8') !== content) throw failure('回滚后校验失败', 'EAS_SETTINGS_ROLLED_BACK');
  return { restored: true, filePath, backupPath, values: parseAssignments(content) };
}

module.exports = { EDITABLE_FIELDS, ENVIRONMENT_FILE_NAME, TIMESTAMPED_BACKUP_PATTERN, parseAssignments, readEasConnectionSettings, writeEasConnectionSettings, rollbackEasConnectionSettings, normalizeSettings, resolveEnvironmentFile, planChanges };
