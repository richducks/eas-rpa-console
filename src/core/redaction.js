const os = require('os');

// S2-08：日志/诊断脱敏覆盖密码、令牌、用户名、主机名、路径（home 与用户目录段）、账号与数据中心标识。
const SENSITIVE_KEYS = /(password|passwd|secret|token|credential|clipboard|authorization|api[_-]?key|private[_-]?key|cookie|^hostname$|^user_?name$|^data_?center$)/i;

function redactString(text, home = os.homedir()) {
  let out = text
    .replace(/(password|passwd|secret|token|credential)\s*[=:]\s*([^\s,;]+)/gi, '$1=[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+/gi, '$1[REDACTED]')
    // URL / JDBC 内嵌凭据：scheme://user:pass@host、jdbc:oracle:thin:user/pass@host
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\/\s:@]+):([^\/\s@]+)@/gi, '$1[REDACTED]@')
    .replace(/(jdbc:[a-z0-9]+:)(thin:)?([^\/\s:@]+)\/([^@\s]+)@/gi, '$1$2[REDACTED]@');
  if (home && home.length > 1) out = out.split(home).join('~');
  return out
    .replace(/([A-Za-z]:\\Users\\)[^\\/\s]+/gi, '$1[USER]')
    .replace(/(\/home\/)[^/\s]+/g, '$1[USER]')
    .replace(/(\/Users\/)[^/\s]+/g, '$1[USER]');
}

function redact(value, seen = new WeakSet()) {
  if (typeof value === 'string') return redactString(value);
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => redact(item, seen));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SENSITIVE_KEYS.test(key) ? '[REDACTED]' : redact(item, seen)]));
}

module.exports = { SENSITIVE_KEYS, redactString, redact };
