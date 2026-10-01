const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./redaction');

class StructuredLogger {
  constructor(logDirectory) {
    this.logDirectory = logDirectory;
    fs.mkdirSync(logDirectory, { recursive: true, mode: 0o700 });
    this.filePath = path.join(logDirectory, `eas-rpa-${new Date().toISOString().slice(0, 10)}.jsonl`);
  }
  createRunId() { return `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`; }
  write(level, event, context = {}) {
    const entry = redact({ timestamp: new Date().toISOString(), level, event, ...context });
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  }
  readRecent(limit = 200, maxBytes = 256 * 1024) {
    if (!fs.existsSync(this.filePath)) return [];
    const stat = fs.statSync(this.filePath);
    if (!stat.size) return [];
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(this.filePath, 'r');
    try { fs.readSync(fd, buffer, 0, length, stat.size - length); }
    finally { fs.closeSync(fd); }
    const text = buffer.toString('utf8');
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (stat.size > length && lines.length) lines.shift();
    return lines.slice(-Math.max(0, limit)).flatMap(line => {
      try { return [redact(JSON.parse(line))]; }
      catch { return []; }
    });
  }
}

module.exports = { StructuredLogger };
