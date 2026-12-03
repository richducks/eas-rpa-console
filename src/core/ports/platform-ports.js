'use strict';
// S1-03 Platform Ports：平台适配器统一契约（可执行版）。
// 契约文档见 docs/s1-platform-ports.md；任何 createXxxAdapter 产物必须通过 validatePlatformAdapter。
// 核心业务层（src/core）只允许通过这些端口触达平台能力；
// 平台判断、进程调用、系统路径、系统凭据 API 只能出现在适配器与组合根（S1-02 边界）。

const PORT_DEFINITIONS = [
  {
    port: 'identity',
    title: '平台标识',
    required: [
      { name: 'id', kind: 'value' },
      { name: 'rawPlatform', kind: 'value' },
      { name: 'isWindows', kind: 'value' },
      { name: 'isLinux', kind: 'value' },
      { name: 'isMac', kind: 'value' }
    ]
  },
  {
    port: 'client-discovery',
    title: '客户端发现/启动',
    required: [
      { name: 'launcherFilter', kind: 'value' },
      { name: 'commandProbe', kind: 'function' },
      { name: 'wrapStartupScript', kind: 'function' },
      { name: 'commandExists', kind: 'function' }
    ]
  },
  {
    port: 'process-lifecycle',
    title: '进程生命周期',
    required: [
      { name: 'spawnProcess', kind: 'function' },
      { name: 'runTool', kind: 'function' },
      { name: 'isProcessAlive', kind: 'function' },
      { name: 'processIdentity', kind: 'function' },
      { name: 'stopProcess', kind: 'function' },
      { name: 'descendants', kind: 'function' }
    ]
  },
  {
    port: 'credentials',
    title: '凭据存储',
    required: [{ name: 'credentials', kind: 'value' }],
    nested: {
      container: 'credentials',
      required: [
        { name: 'check', kind: 'function' },
        { name: 'get', kind: 'function' },
        { name: 'store', kind: 'function' },
        { name: 'delete', kind: 'function' }
      ]
    }
  },
  {
    port: 'paths-files',
    title: '路径/文件',
    required: [
      { name: 'defaultDesktopFile', kind: 'value' },
      { name: 'defaultClientDirectory', kind: 'value' },
      { name: 'startupScriptName', kind: 'value' },
      { name: 'javaExecutableName', kind: 'value' },
      { name: 'classPathDelimiter', kind: 'value' }
    ]
  },
  {
    port: 'permission-probe',
    title: '权限探测',
    required: [
      { name: 'environmentCommands', kind: 'value' },
      { name: 'detectSession', kind: 'function' },
      { name: 'probeAccessibility', kind: 'function' }
    ]
  },
  {
    port: 'window-focus',
    title: '窗口/焦点',
    required: [
      { name: 'findLoginWindow', kind: 'function' },
      { name: 'loginVerificationMode', kind: 'value' }
    ],
    optional: [
      { name: 'concealLoginWindow', kind: 'function' },
      { name: 'probeLoginControls', kind: 'function' }
    ]
  },
  {
    port: 'diagnostics',
    title: '诊断',
    required: [
      { name: 'describeCapabilities', kind: 'function' },
      { name: 'supportsAtspi', kind: 'value' }
    ]
  }
];

function memberMatches(adapter, member) {
  const value = adapter?.[member.name];
  return member.kind === 'function' ? typeof value === 'function' : value !== undefined;
}

function validatePlatformAdapter(adapter) {
  const missing = [];
  const optionalMissing = [];
  for (const definition of PORT_DEFINITIONS) {
    for (const member of definition.required) {
      if (!memberMatches(adapter, member)) missing.push({ port: definition.port, ...member });
    }
    for (const member of definition.optional || []) {
      if (!memberMatches(adapter, member)) optionalMissing.push({ port: definition.port, ...member });
    }
    const nested = definition.nested;
    if (nested) {
      const container = adapter?.[nested.container];
      for (const member of nested.required) {
        if (!memberMatches(container, member)) missing.push({ port: definition.port, container: nested.container, ...member });
      }
    }
  }
  return { ok: missing.length === 0, missing, optionalMissing };
}

function assertPlatformAdapter(adapter, label = 'platform adapter') {
  const result = validatePlatformAdapter(adapter);
  if (!result.ok) {
    const detail = result.missing.map(item => `${item.port}.${item.container ? `${item.container}.` : ''}${item.name}(${item.kind})`).join(', ');
    throw Object.assign(new Error(`${label} 未满足 Platform Ports 契约，缺失：${detail}`), {
      code: 'PLATFORM_PORT_CONTRACT_VIOLATION',
      details: result.missing
    });
  }
  return adapter;
}

module.exports = { PORT_DEFINITIONS, validatePlatformAdapter, assertPlatformAdapter };
