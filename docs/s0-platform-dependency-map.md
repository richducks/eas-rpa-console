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
