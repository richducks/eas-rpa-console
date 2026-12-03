// 子进程环境变量白名单（S2-06）：EAS 客户端与 AttachHelper 只继承运行必需的系统变量，
// 不把主进程环境里的无关秘密（API key、令牌、代理密码等）带进子进程。
// 纯函数，不读 process.env；父环境由调用方传入，便于测试。

const COMMON_VARIABLES = Object.freeze(['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TZ', 'TERM', 'JAVA_HOME']);

const PLATFORM_VARIABLES = Object.freeze({
  windows: Object.freeze(['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERDOMAIN', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432', 'SYSTEMDRIVE', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'SESSIONNAME']),
  linux: Object.freeze(['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'XDG_SESSION_ID', 'XDG_CURRENT_DESKTOP', 'XDG_DATA_DIRS', 'XDG_CONFIG_DIRS', 'DBUS_SESSION_BUS_ADDRESS', 'DESKTOP_SESSION']),
  macos: Object.freeze(['DISPLAY', 'XPC_FLAGS', 'XPC_SERVICE_NAME', '__CF_USER_TEXT_ENCODING', 'TMPDIR']),
  generic: Object.freeze(['DISPLAY', 'WAYLAND_DISPLAY'])
});

// 显式传入的额外变量按名字白名单外的"配置声明"对待：只接受字符串值，拒绝 __proto__ 这类键名。
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function buildChildEnvironment({ platform = {}, parentEnv = {}, extra = {} } = {}) {
  const platformId = PLATFORM_VARIABLES[platform.id] ? platform.id : 'generic';
  const caseInsensitive = platformId === 'windows';
  const allowed = new Set([...COMMON_VARIABLES, ...PLATFORM_VARIABLES[platformId]].map(name => (caseInsensitive ? name.toUpperCase() : name)));
  const result = Object.create(null);
  for (const [name, value] of Object.entries(parentEnv)) {
    if (typeof value !== 'string') continue;
    if (UNSAFE_KEYS.has(name)) continue;
    if (!allowed.has(caseInsensitive ? name.toUpperCase() : name)) continue;
    result[name] = value;
  }
  for (const [name, value] of Object.entries(extra || {})) {
    if (typeof value !== 'string' || UNSAFE_KEYS.has(name) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    result[name] = value;
  }
  // 返回普通对象以便跨层传递；键已过滤，不引入原型污染。
  return { ...result };
}

module.exports = { COMMON_VARIABLES, PLATFORM_VARIABLES, buildChildEnvironment };
