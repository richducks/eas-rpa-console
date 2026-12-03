# S0-05 平台依赖地图（自动扫描）

扫描范围: src/ 与 scripts/（排除 node_modules）

## 按文件命中统计（每类计数）
| 文件 | platform-branch | proc-exec | windows | linux | macos | java-stack | python-stack | credentials | env-vars |
|---|---|---|---|---|---|---|---|---|---|
| scripts/acceptance-check.js | 2 | 0 | 4 | 11 | 0 | 0 | 3 | 1 | 0 |
| scripts/require-host.js | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| src/automation/discover_datacenters.py | 0 | 0 | 0 | 3 | 0 | 0 | 1 | 0 | 0 |
| src/automation/java/AttachHelper.java | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 |
| src/automation/java/DataCenterAgent.java | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 16 | 0 |
| src/automation/probe_atspi_controls.py | 0 | 0 | 0 | 3 | 0 | 0 | 1 | 5 | 0 |
| src/core/client-settings.js | 0 | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| src/core/config.js | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 |
| src/core/credentials.js | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 | 0 |
| src/core/datacenter-discovery.js | 0 | 1 | 1 | 0 | 0 | 1 | 0 | 1 | 0 |
| src/core/desktop-integration.js | 0 | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 0 |
| src/core/diagnostics.js | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 5 | 0 |
| src/core/eas-connection-settings.js | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 |
| src/core/environment.js | 1 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 0 |
| src/core/login-automation.js | 0 | 1 | 1 | 0 | 0 | 4 | 0 | 4 | 0 |
| src/core/process-manager.js | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| src/core/redaction.js | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 4 | 0 |
| src/core/runner.js | 0 | 0 | 1 | 2 | 0 | 0 | 0 | 14 | 0 |
| src/main.js | 2 | 0 | 0 | 1 | 0 | 6 | 0 | 11 | 17 |
| src/platform/generic.js | 0 | 1 | 0 | 2 | 0 | 0 | 0 | 2 | 0 |
| src/platform/index.js | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| src/platform/linux.js | 0 | 1 | 0 | 54 | 0 | 0 | 6 | 2 | 0 |
| src/platform/macos.js | 0 | 1 | 0 | 2 | 2 | 0 | 1 | 3 | 0 |
| src/platform/shared.js | 0 | 2 | 0 | 5 | 0 | 0 | 0 | 33 | 0 |
| src/platform/windows.js | 0 | 2 | 14 | 2 | 0 | 0 | 0 | 13 | 0 |
| src/preload.js | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 0 |
| src/renderer/app.js | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 50 | 0 |
| src/renderer/desktop-api.js | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| src/renderer/index.html | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 6 | 0 |
| src/renderer/styles.css | 0 | 0 | 0 | 0 | 5 | 0 | 0 | 0 | 0 |

## process.env 变量使用
- EAS_RPA_SCREENSHOT: 3
- EAS_RPA_USER_DATA_DIR: 2
- EAS_RPA_LAYOUT_REPORT: 2
- EAS_RPA_SCREENSHOT_WIDTH: 1
- EAS_RPA_SCREENSHOT_HEIGHT: 1
- EAS_RPA_SCREENSHOT_PAGE: 1
- EAS_RPA_SCREENSHOT_MODAL: 1
- EAS_RPA_SCREENSHOT_THEME: 1
- APPIMAGE: 1
- XDG_SESSION_TYPE: 1
- SESSIONNAME: 1
- DISPLAY: 1
- WAYLAND_DISPLAY: 1

## src 目录文件数
- src/: 2
- src/automation: 2
- src/automation/java: 2
- src/core: 20
- src/platform: 6
- src/renderer: 6


## 附：S1 边界治理结果（2026-12-03）

本表 S0 记录的核心层平台耦合已全部治理（S1-02/S1-03）：

- `process-manager.js`：spawn → `platform.spawnProcess`；kill 探活 → `platform.isProcessAlive`
- `login-automation.js`：execFile → `platform.runTool`（attachHelper 默认）；`isWindows` 业务判断三处 → `platform.loginVerificationMode / javaExecutableName / classPathDelimiter`
- `datacenter-discovery.js`：execFileAsync → `platform.runTool`
- `client-settings.js`：默认 spawn → `platform.spawnProcess`

现状（可执行检查 `npm run check:boundary`，规则 R1-R5）：src/core 24 个文件零 child_process / process.platform / 凭据 API 调用 / 系统路径 / electron 依赖。平台判断仅存在于 src/platform 适配器与 src/main.js 组合根。

新增契约产物：src/core/ports/platform-ports.js（八端口可执行契约）、src/core/platform-capabilities.js（九维能力模型）、src/core/automation/backend-contract.js（自动化协议）、src/core/permission-guidance.js（权限引导）；契约文档 docs/s1-platform-ports.md；原型证据 prototype/java-agent/README.md。
