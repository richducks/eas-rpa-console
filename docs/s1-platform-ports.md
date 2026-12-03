# S1 Platform Ports 契约与 Domain/Application 边界（v1.0，2026-12-03）

对应路线图 S1-02 / S1-03 / S1-04。原则：平台 Adapter 必须先有统一契约再逐个实现；业务代码不散落平台判断。

## 1. Platform Ports 端口目录

统一契约的可执行定义在 `src/core/ports/platform-ports.js`（`PORT_DEFINITIONS` + `validatePlatformAdapter`）。
四个适配器（windows / linux / macos / generic）均由 `createPlatformAdapter` 产出并通过契约校验。

| 端口 | 职责 | 契约成员（required） | 可选成员 |
|---|---|---|---|
| identity | 平台标识与布尔判断 | `id` `rawPlatform` `isWindows` `isLinux` `isMac` | — |
| client-discovery | 客户端发现/启动 | `launcherFilter` `commandProbe()` `wrapStartupScript()` `commandExists()` | — |
| process-lifecycle | 进程生命周期 | `spawnProcess()` `runTool()` `isProcessAlive()` `stopProcess()` `descendants()` | — |
| credentials | 凭据存储 | `credentials.{check,get,store,delete}` | — |
| paths-files | 路径/文件约定 | `defaultDesktopFile` `defaultClientDirectory` `startupScriptName` `javaExecutableName` `classPathDelimiter` | — |
| permission-probe | 权限/环境探测 | `environmentCommands` `detectSession()` `probeAccessibility()` | — |
| window-focus | 窗口/焦点 | `findLoginWindow()` `loginVerificationMode` | `concealLoginWindow()` `probeLoginControls()` |
| diagnostics | 诊断 | `describeCapabilities()` `supportsAtspi` | — |

关键语义约定：

- `spawnProcess(spec, {environment, stdio, windowsHide})` 返回 Node child handle；`runTool(executable, args, {timeoutMs, maxBuffer, windowsHide})` 运行到结束并捕获 stdout/stderr；两者实现由 `src/platform/shared.js#createProcessPort` 提供，四个适配器共用，核心层不得直接 `require('child_process')`。
- `loginVerificationMode ∈ {'agent','window-close'}`：登录结果校验方式，替代业务代码里的 `isWindows` 判断（S1-02）。
- 可选端口缺失时必须显式表达"不支持"，用原因码返回（如 `WINDOW_HIDE_UNSUPPORTED`、`WINDOW_HIDE_NOT_REQUIRED`），不允许静默吞掉。
- 凭据端口原因码：`CREDENTIAL_AVAILABLE / CREDENTIAL_MISSING / KEYRING_UNAVAILABLE / SECRET_TOOL_UNAVAILABLE / CREDENTIAL_STORE_FAILED / CREDENTIAL_READ_FAILED` 等，后端标识 `keytar / secret-tool / windows-dpapi`。

## 2. Domain/Application 边界（S1-02）

可执行检查：`npm run check:boundary`（`scripts/check-platform-boundary.js`），扫描 `src/core/**/*.js`：

| 规则 | 禁止内容 | 依据 |
|---|---|---|
| R1 | `process.platform` | 平台判断只允许出现在 `src/platform` 适配器与 `src/main.js` 组合根（`src/main/` 各模块同样不得直接读取，由 `tests/main-structure.test.js` 校验） |
| R2 | `require('child_process')` | 进程操作必须走 process-lifecycle 端口 |
| R3 | 凭据 API 调用：`require/import keytar`、`keytar.get/set/deletePassword`、`secret-tool` 命令串、`ProtectedData`、`System.Security`、`SecItemCopyMatching` | 凭据后端实现只允许在 `src/platform`；`password_keyring_*` 字段名、后端标识与解释文案（如 `'keytar'`、`DPAPI`）不受限 |
| R4 | 系统路径：`/opt/`、`/usr/`、`/Applications/`、`C:\\` 等 | 平台默认路径只在适配器中定义 |
| R5 | `require('electron')` | 核心业务不得依赖桌面 API；桌面 API 属于 `src/main.js`、`src/main/`、`src/preload.js`、renderer UI 层 |

扫描范围不含 `src/renderer`、`src/preload.js`、`src/main.js`、`src/main/`：renderer 是桌面 UI 层（Electron API 是其本职），main 是组合根（负责选择适配器，允许 `process.platform`）。

## 3. PlatformCapabilities（S1-04）

统一能力模型见 `src/core/platform-capabilities.js`：对 OS、架构、桌面会话、EAS 客户端、Java、Attach、辅助功能、凭据存储、执行模式九个维度给出 `available / degraded / unavailable / unknown` 级别 + 机器可读原因码，由 `probeEnvironment` 的探测结果归一化而来。

## 4. Automation Backend 契约（S1-05）

统一请求/响应/超时/取消/错误协议见 `src/core/automation/backend-contract.js`：Java Swing Agent 与 Windows/macOS/Linux Accessibility 后端共用 `AutomationRequest/AutomationResponse` 结构与错误分类（`BACKEND_UNAVAILABLE / TIMEOUT / CANCELLED / TARGET_LOST / PERMISSION_DENIED / OPERATION_FAILED`）。
