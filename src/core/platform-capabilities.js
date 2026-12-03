'use strict';
// S1-04 PlatformCapabilities：统一能力模型。
// 每个维度 level ∈ available/degraded/unavailable/unknown + 机器可读 reasonCode（UPPER_SNAKE，沿用既有错误码惯例）。
// 依据 ADR-0005：能力矩阵必须显式声明"不支持"，禁止静默降级；Remote Executor 仅契约预留 executionMode。
// 产物为确定性纯函数：输入 probeEnvironment 的环境证据 + 平台适配器，不产生任何进程或 IO。

const CAPABILITY_LEVELS = Object.freeze(['available', 'degraded', 'unavailable', 'unknown']);

function dimension(level, reasonCode, detail, extra = {}) {
  return { level, reasonCode, detail: detail == null ? '' : String(detail), ...extra };
}

function javaEvidence(tools = {}) {
  const keys = Object.keys(tools);
  const found = keys.find(key => /^java(\.exe)?$/i.test(key) && tools[key] === true);
  if (found) return { level: 'available', key: found };
  const probed = keys.find(key => /^java(\.exe)?$/i.test(key));
  if (probed) return { level: 'unavailable', key: probed };
  return { level: 'unknown', key: null };
}

function buildPlatformCapabilities({ environment = {}, platform = {} } = {}) {
  const system = environment.system || {};
  const session = environment.session || {};
  const tools = environment.tools || {};
  const launcher = environment.launcher || {};
  const adapterId = platform.id || null;

  const dimensions = {
    os: dimension('available', 'OS_PROBE_OK', system.platform || ''),
    arch: dimension('available', 'ARCH_DETECTED', system.architecture || ''),
    desktopSession: session.type && session.type !== 'unknown'
      ? dimension('available', 'SESSION_DETECTED', session.type)
      : dimension('unknown', 'SESSION_TYPE_UNKNOWN', session.type || null),
    easClient: launcher.parsed
      ? dimension('available', 'CLIENT_LAUNCHER_READY', launcher.source || launcher.command || '')
      : launcher.configured
        ? dimension('degraded', 'CLIENT_LAUNCHER_UNRESOLVED', launcher.error || '')
        : dimension('unavailable', 'CLIENT_NOT_CONFIGURED', '')
  };

  const java = javaEvidence(tools);
  dimensions.java = dimension(
    java.level,
    java.level === 'available' ? 'JAVA_COMMAND_FOUND' : java.level === 'unavailable' ? 'JAVA_COMMAND_MISSING' : 'JAVA_NOT_PROBED',
    java.key || ''
  );

  // Attach 依赖目标 JVM 可附加（S1-06 原型前不宣称已验证）：Java 就绪也只是降级态。
  dimensions.attach = java.level === 'available'
    ? dimension('degraded', 'ATTACH_RUNTIME_UNVERIFIED', java.key || '', { runtimeVerified: false })
    : java.level === 'unknown'
      ? dimension('unknown', 'JAVA_NOT_PROBED', '')
      : dimension('unavailable', 'JAVA_COMMAND_MISSING', java.key || '');

  const accessibilityReady = Boolean(tools.dogtail || tools.atspi);
  dimensions.accessibility = accessibilityReady
    ? dimension('available', 'ACCESSIBILITY_BACKEND_READY', tools.dogtail ? 'dogtail' : 'atspi')
    : adapterId === 'windows'
      ? dimension('unavailable', 'ACCESSIBILITY_AGENT_PATH_INSTEAD', 'Java Swing Agent 为主路径')
      : platform.supportsAtspi
        ? dimension('unavailable', 'ACCESSIBILITY_TOOLS_MISSING', 'AT-SPI/dogtail 不可用')
        : dimension('unavailable', 'ACCESSIBILITY_NOT_IMPLEMENTED', adapterId || '');

  if (adapterId === 'windows') {
    dimensions.credentialStore = dimension('available', 'WINDOWS_DPAPI_STORE', 'windows-dpapi');
  } else if (adapterId === 'linux') {
    if (tools['secret-tool'] === true) dimensions.credentialStore = dimension('available', 'SECRET_SERVICE_AVAILABLE', 'secret-tool');
    else if (tools['secret-tool'] === false) dimensions.credentialStore = dimension('degraded', 'KEYTAR_FALLBACK', 'keytar');
    else dimensions.credentialStore = dimension('unknown', 'CREDENTIAL_BACKEND_UNPROBED', '');
  } else if (adapterId === 'macos') {
    dimensions.credentialStore = dimension('degraded', 'KEYCHAIN_UNVERIFIED', 'keytar（缺实机验收）');
  } else {
    dimensions.credentialStore = dimension('unavailable', 'CREDENTIAL_STORE_NOT_IMPLEMENTED', adapterId || '');
  }

  dimensions.executionMode = dimension('available', 'LOCAL_EXECUTOR_ACTIVE', 'Local Executor（ADR-0005）', { remoteReserved: true });

  for (const [name, entry] of Object.entries(dimensions)) {
    if (!CAPABILITY_LEVELS.includes(entry.level)) {
      throw Object.assign(new Error(`能力维度 ${name} 使用了未定义的级别 ${entry.level}`), { code: 'CAPABILITY_LEVEL_INVALID' });
    }
  }

  return {
    schemaVersion: 1,
    platform: adapterId,
    executionMode: 'local',
    remoteReserved: true,
    dimensions
  };
}

module.exports = { CAPABILITY_LEVELS, buildPlatformCapabilities };
