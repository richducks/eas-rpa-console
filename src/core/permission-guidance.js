'use strict';
// S1-09 权限检测/解释/授权引导：统一输出 { permission, status, explanation, guidance, canAutoGrant }。
// 原则：只检测、解释、引导，绝不代用户授权或绕过系统安全机制（路线图 S1-09）。
// status ∈ ok / missing / unverified / not-required；canAutoGrant 恒为 false。

const PERMISSION_STATUS = Object.freeze(['ok', 'missing', 'unverified', 'not-required']);

function entry(permission, status, explanation, guidance) {
  if (!PERMISSION_STATUS.includes(status)) {
    throw Object.assign(new Error(`权限状态非法：${status}`), { code: 'PERMISSION_STATUS_INVALID' });
  }
  return { permission, status, explanation, guidance: guidance || [], canAutoGrant: false };
}

function accessibilityEntry({ platform, tools }) {
  if (tools.atspi || tools.dogtail) {
    return entry('accessibility', 'ok', '辅助功能接口可连接（AT-SPI/dogtail）。', []);
  }
  if (platform.id === 'windows') {
    return entry('accessibility', 'not-required', 'Windows 走 Java Swing Agent 主路径，不需要系统辅助功能授权。');
  }
  if (platform.id === 'macos') {
    return entry('accessibility', 'unverified', 'macOS 辅助功能方案尚未验收，当前不宣称可用。');
  }
  return entry('accessibility', 'missing', '未检测到 AT-SPI/dogtail，Linux 自动登录的辅助功能后端不可用。', [
    '安装 AT-SPI 栈：sudo apt install at-spi2-core python3-pyatspi（或 dogtail）',
    '桌面会话需在「设置 → 无障碍」确认辅助功能服务可用（Wayland 会话依赖更严格）',
    '重新运行环境检测确认 tools.atspi = true'
  ]);
}

function credentialStoreEntry({ platform, tools }) {
  if (platform.id === 'windows') {
    return entry('credential-store', 'ok', '使用当前 Windows 用户作用域 DPAPI，无需额外授权。');
  }
  if (tools['secret-tool'] === true) {
    return entry('credential-store', 'ok', 'Secret Service（secret-tool）可用，凭据将写入系统 Keyring。');
  }
  if (platform.id === 'macos') {
    return entry('credential-store', 'unverified', 'Keychain 集成尚未实机验收。');
  }
  if (tools['secret-tool'] === false) {
    return entry('credential-store', 'missing', '系统 Keyring 服务不可用，将回退到应用内置 keytar 存储。', [
      '确认桌面会话已启动 gnome-keyring / KWallet（GNOME: seahorse 检查「登录」钥匙环）',
      '或安装 secret-service 工具：sudo apt install libsecret-tools'
    ]);
  }
  return entry('credential-store', 'unverified', '凭据后端未完成探测。');
}

function windowControlEntry({ platform, tools }) {
  if (platform.id === 'windows') {
    return entry('window-control', 'not-required', '窗口定位由 Java Agent 完成，不需要窗口管理工具。');
  }
  if (tools.wmctrl || (tools.xwininfo && tools.xprop)) {
    return entry('window-control', 'ok', '窗口定位工具可用（wmctrl 或 xwininfo+xprop）。');
  }
  return entry('window-control', 'missing', '缺少 X11 窗口定位工具，X11 会话下无法定位 EAS 登录窗口。', [
    '安装窗口工具：sudo apt install wmctrl x11-utils（xwininfo/xprop 在 x11-utils 包）',
    'Wayland 会话仍需 AT-SPI 辅助功能路径（见 accessibility 权限）'
  ]);
}

function javaEntry({ tools }) {
  const keys = Object.keys(tools).filter(key => /^java(\.exe)?$/i.test(key));
  if (keys.some(key => tools[key] === true)) {
    return entry('java', 'ok', '检测到 Java 命令，Attach Agent 可运行。');
  }
  if (keys.length) {
    return entry('java', 'missing', '未找到可用的 Java 命令，Agent 主路径不可用。', [
      '安装 JDK 8 及以上：如 sudo apt install openjdk-8-jre（EAS 客户端自带 clientjdk 时无需系统级安装）',
      '确认 EAS 客户端目录含 clientjdk（<client>/../clientjdk/bin/java）'
    ]);
  }
  return entry('java', 'unverified', 'Java 未纳入本轮环境探测。');
}

function detectPermissions({ environment = {}, platform = {} } = {}) {
  const tools = environment.tools || {};
  return [
    accessibilityEntry({ platform, tools }),
    credentialStoreEntry({ platform, tools }),
    windowControlEntry({ platform, tools }),
    javaEntry({ tools })
  ];
}

module.exports = { PERMISSION_STATUS, detectPermissions };
