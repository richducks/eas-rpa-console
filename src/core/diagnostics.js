const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./redaction');

function sanitizeText(value) {
  if (typeof value !== 'string') return value;
  const home = os.homedir();
  let text = redact(value);
  if (home) text = text.split(home).join('~');
  return text
    .replace(/([A-Za-z]:\\Users\\)[^\\/\s]+/gi, '$1[USER]')
    .replace(/(\/home\/)[^/\s]+/g, '$1[USER]')
    .replace(/(\/Users\/)[^/\s]+/g, '$1[USER]');
}

function alias(prefix, value, aliases) {
  if (value == null || value === '') return null;
  const key = `${prefix}:${String(value)}`;
  if (!aliases.has(key)) aliases.set(key, `${prefix}-${String(aliases.size + 1).padStart(2, '0')}`);
  return aliases.get(key);
}

function sanitizeValue(value, aliases, key = '') {
  if (typeof value === 'string') return sanitizeText(value);
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, aliases, key));
  return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => {
    if (/^(hostname|username|user_name)$/i.test(childKey)) return [childKey, '[REDACTED]'];
    if (/account_id/i.test(childKey)) return [childKey, alias('account', childValue, aliases)];
    if (/client_id/i.test(childKey)) return [childKey, alias('client', childValue, aliases)];
    if (/password|secret|token|credential|clipboard/i.test(childKey)) return [childKey, '[REDACTED]'];
    return [childKey, sanitizeValue(childValue, aliases, childKey)];
  }));
}

function sanitizeConfig(config = {}, aliases = new Map()) {
  const clients = Array.isArray(config.clients) ? config.clients : [];
  const accounts = Array.isArray(config.accounts) ? config.accounts : [];
  const clientAliasById = new Map(clients.map(client => [client.id, alias('client', client.id, aliases)]));
  return {
    global: sanitizeValue(config.global || {}, aliases),
    ui: { login_window_title: sanitizeText(config.ui?.login_window_title || '') },
    active_client_id: clientAliasById.get(config.active_client_id) || null,
    clients: clients.map(client => ({
      id: clientAliasById.get(client.id),
      detected_version: client.detected_version || null,
      compatibility_mode: !client.detected_version,
      launcher: {
        has_client_directory: Boolean(client.client_directory),
        has_desktop_file: Boolean(client.desktop_file),
        has_custom_command: Array.isArray(client.command) && client.command.length > 0,
        client_directory: client.client_directory ? sanitizeText(client.client_directory) : null,
        desktop_file: client.desktop_file ? sanitizeText(client.desktop_file) : null
      },
      data_center_count: Array.isArray(client.data_centers) ? client.data_centers.length : 0
    })),
    accounts: accounts.map(account => ({
      id: alias('account', account.id, aliases),
      client_id: clientAliasById.get(account.client_id) || alias('client', account.client_id, aliases),
      data_center: alias('datacenter', account.data_center, aliases),
      enabled: account.enabled === true,
      credential_reference_configured: Boolean(account.password_keyring_service && account.password_keyring_key)
    }))
  };
}

function sanitizePlatformCapabilities(model) {
  if (!model || typeof model !== 'object') return null;
  const dimensions = {};
  for (const [name, entry] of Object.entries(model.dimensions || {})) {
    dimensions[name] = { level: entry.level, reasonCode: entry.reasonCode, detail: sanitizeText(entry.detail || '') };
    if (entry.runtimeVerified !== undefined) dimensions[name].runtimeVerified = Boolean(entry.runtimeVerified);
    if (entry.remoteReserved !== undefined) dimensions[name].remoteReserved = Boolean(entry.remoteReserved);
  }
  return {
    schema_version: model.schemaVersion || 1,
    platform: model.platform || null,
    execution_mode: model.executionMode || null,
    remote_reserved: Boolean(model.remoteReserved),
    dimensions
  };
}

function sanitizeEnvironment(environment = {}, aliases = new Map()) {
  return {
    timestamp: environment.timestamp || null,
    system: {
      platform: sanitizeText(environment.system?.platform || ''),
      architecture: environment.system?.architecture || null,
      hostname: '[REDACTED]'
    },
    session: sanitizeValue(environment.session || {}, aliases),
    tools: sanitizeValue(environment.tools || {}, aliases),
    launcher: environment.launcher ? {
      configured: Boolean(environment.launcher.configured),
      readable: Boolean(environment.launcher.readable),
      parsed: Boolean(environment.launcher.parsed),
      error: sanitizeText(environment.launcher.error || ''),
      source: sanitizeText(environment.launcher.source || ''),
      version: environment.launcher.version || null,
      clientId: alias('client', environment.launcher.clientId, aliases)
    } : null,
    capabilities: (environment.capabilities || []).map(item => ({
      id: item.id,
      name: sanitizeText(item.name),
      detail: sanitizeText(item.detail),
      available: Boolean(item.available),
      status: sanitizeText(item.status)
    })),
    platform_capabilities: sanitizePlatformCapabilities(environment.platformCapabilities)
  };
}

function sanitizeLogs(logs = [], aliases = new Map()) {
  return logs.map(entry => sanitizeValue(redact(entry), aliases));
}

function buildDiagnosticSnapshot({ config, environment, logs = [], appInfo = {}, generatedAt = new Date().toISOString() }) {
  const aliases = new Map();
  return {
    schema_version: 1,
    generated_at: generatedAt,
    app: sanitizeValue(appInfo, aliases),
    summary: {
      client_count: Array.isArray(config?.clients) ? config.clients.length : 0,
      account_count: Array.isArray(config?.accounts) ? config.accounts.length : 0,
      launcher_ready: Boolean(environment?.launcher?.parsed),
      available_capabilities: (environment?.capabilities || []).filter(item => item.available).length,
      capability_count: (environment?.capabilities || []).length,
      recent_log_count: logs.length
    },
    config: sanitizeConfig(config, aliases),
    environment: sanitizeEnvironment(environment, aliases),
    recent_logs: sanitizeLogs(logs, aliases)
  };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function createZip(entries, now = new Date()) {
  const locals = [];
  const central = [];
  let offset = 0;
  const stamp = dosTimestamp(now);
  for (const [name, content] of Object.entries(entries)) {
    const filename = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const checksum = crc32(data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(stamp.time, 10);
    localHeader.writeUInt16LE(stamp.day, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(filename.length, 26);
    localHeader.writeUInt16LE(0, 28);
    locals.push(localHeader, filename, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(stamp.time, 12);
    centralHeader.writeUInt16LE(stamp.day, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(filename.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, filename);
    offset += localHeader.length + filename.length + data.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, end]);
}

function diagnosticEntries(snapshot) {
  const pretty = value => `${JSON.stringify(value, null, 2)}\n`;
  return {
    'manifest.json': pretty({ schema_version: snapshot.schema_version, generated_at: snapshot.generated_at, app: snapshot.app, summary: snapshot.summary }),
    'config.json': pretty(snapshot.config),
    'environment.json': pretty(snapshot.environment),
    'recent-logs.json': pretty(snapshot.recent_logs),
    'README.txt': 'EAS Cloud 登录诊断包\n\n此文件由本机登录壳自动生成。用户名、主机名、凭据字段与账号/客户端内部标识已脱敏或别名化。\n诊断包不包含密码明文。\n'
  };
}

function writeDiagnosticBundle(filePath, snapshot) {
  const zip = createZip(diagnosticEntries(snapshot));
  fs.writeFileSync(filePath, zip, { mode: 0o600 });
  return { filePath, bytes: zip.length, sha256: crypto.createHash('sha256').update(zip).digest('hex') };
}

module.exports = { sanitizeText, sanitizeConfig, sanitizeEnvironment, sanitizePlatformCapabilities, sanitizeLogs, buildDiagnosticSnapshot, createZip, diagnosticEntries, writeDiagnosticBundle };
