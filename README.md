# Enterprise Login Hub

当前源码版本为 **0.34.0**（应用名 Enterprise Login Hub，旧称 EAS RPA Workbench）。这一版把产品方向改为现代 Electron/RPA 工作台：登录、运行检测、客户端连接配置和自动化任务统一放在一个桌面应用里；登录成功后不会退出 Electron，而是进入侧边导航式工作台。真实 EAS 客户端仍作为底层业务会话运行，业务单据页面将按模块逐步迁移到 Electron，不把尚未接入的数据页面伪装成已完成。

## 目录结构

| 目录 | 内容 |
|---|---|
| `src` | Electron 主进程、界面、自动化与核心逻辑 |
| `src/platform` | Windows / Linux / macOS 平台策略适配层，业务代码不直接判断操作系统 |
| `tests` | Node.js 自动化测试 |
| `scripts` | 构建、平台边界检查与验收脚本 |
| `build` | 图标、Java 辅助工具和构建资源 |
| `skill/eascloud-ubuntu-rpa` | EAS Cloud Ubuntu RPA Skill |
| `docs/screenshots` | 当前界面截图 |
| `docs/PROJECT_MIGRATION.md` | 从原 `kingdee-eas` 工作区迁移到独立仓库的版本整理说明 |
| `dist` | 构建产物；仅分发已验证的对应平台版本 |

## 最新发布包

Linux 版本已在本机完成构建，包内核验与 acceptance v0.34.0 均通过：

- Ubuntu 免安装：`dist/Enterprise-Login-Hub-0.34.0-x86_64.AppImage`
- Ubuntu/Debian 安装包：`dist/Enterprise-Login-Hub-0.34.0-amd64.deb`

Windows NSIS 安装包与 macOS x64/arm64 `.zip` 已在 Linux 上交叉构建（按平台注入对应 `keytar.node` 并验证了包内二进制格式），但**均未签名、未在目标系统实机验证**，实机验证前不得对外分发；macOS 首次启动需右键打开绕过 Gatekeeper。

AppImage 可直接双击运行。如当前系统未启用 FUSE，建议安装 `.deb` 包。

## 开发与构建

```bash
npm ci
npm start
```

```bash
npm run build:linux
npm run build:windows
npm run build:mac
npm run build:web
```

`npm run build:*` 仍会在非目标系统上拒绝执行。v0.34.0 的 win/mac 包是用 `electron-builder --config.npmRebuild=false` 跳过宿主守卫交叉产出的：先按平台预置对应 `keytar.node`，打包后必须还原 Linux 原生版；产物一律视为未验证，分发前必须在目标系统实机构建/验证并完成签名（macOS 还需 Developer ID 公证）。

构建过程会重新生成展开目录和中间文件；`dist` 中的交叉构建产物在实机验证前不得分发。

## 跨平台代码结构

- `src/platform/index.js` 是唯一直接读取 `process.platform` 的位置，并根据系统加载 `windows.js`、`linux.js`、`macos.js` 或 `generic.js`。
- `src/platform/*` 独占凭据、进程树、停止进程、会话探测、命令探测和启动脚本包装等 OS 实现。
- `src/core/*` 负责配置、账号、运行状态机、数据中心探测和登录逻辑，只消费平台适配器接口，不直接调用 PowerShell、`taskkill`、Secret Service、`/proc` 或 `loginctl`。
- Windows：`client.bat` + `cmd.exe`、DPAPI、PowerShell/CIM 进程树、Java Swing Agent。
- Linux：`client.sh` / `.desktop`、Keyring/Secret Service、`/proc` 进程树、X11/AT-SPI + Java Swing Agent。
- macOS：POSIX 启动、Keychain/keytar、`ps` 进程树适配入口；EAS 自动登录仍需实机验收。

## 当前能力

- EAS 风格前置登录窗口：语言、数据中心、用户名、密码、登录、重置直接在主界面完成。
- 保存多个 EAS 客户端安装目录/版本，并使用可编辑备注快速切换。
- 每个客户端独立维护数据中心；账号显式绑定客户端，避免多版本串线。
- EAS 版本仅在有可靠证据时展示；无法确认时使用兼容模式，不阻断运行。
- 从 0.26.x 单客户端结构自动迁移，并保留 `config.yaml.pre-multi-client.bak`。
- 账号启用、停用与添加。
- 原 `EASCloudSetting.desktop` 功能已内置：直接安全读写当前客户端 `bin/set-client-env.sh` 中的更新服务器、EAS 服务器、JVM 内存以及按需更新/CDN/预热/HTTPS 开关；首次修改前自动备份。
- Linux 在 `~/.local/share/applications/` 创建 `EASCloudClient.desktop`（登录模式）和 `EASCloudSetting.desktop`（配置模式），同时清理桌面上的同名副本。
- Linux X11/Wayland 与 Windows 会话、窗口工具、AT-SPI、Secret Service/DPAPI 和启动器的真实探测。
- Linux `.desktop` 与 Windows `client.bat` 启动路径解析及自动化能力矩阵。
- 启动器、超时和失败策略的 YAML 持久化。
- Linux 使用 Keyring/Secret Service，Windows 使用当前用户 DPAPI 加密凭据；配置和日志不保存明文密码。
- 以参数数组启动客户端，不经过 shell 或桌面图标双击。
- 按 run ID、账号 ID 和 PID 记录任务创建的进程。
- 使用 PID、窗口标题和 AT-SPI 识别登录窗口。
- Linux 登录窗口出现后使用只读 AT-SPI 控件探针验证控件，并优先通过 `wmctrl`/`xdotool` 隐藏原生登录窗，让用户只看到 Electron 登录页与工作台。
- 实际登录仍由 Java Swing Agent 提交；用户名控件优先使用 `JLabel.getLabelFor()`、组件名与 AccessibleName 识别。当前业务数据仍来自真实 EAS 会话，Electron 业务页面按模块逐步接入。
- 安全停止仅作用于当前任务明确持有的进程。
- 实时活动、脱敏日志与明暗主题。
- Renderer 业务代码统一通过 `desktop-api.js` 访问桌面能力，不再散布调用 preload bridge。
- 登录事件记录阶段、尝试次数与错误上下文；诊断页显示最近运行时间线。
- 可导出标准 ZIP 诊断包，配置摘要、环境能力和近期结构化日志在导出前脱敏/别名化，不包含密码明文。
- 本项目当前完成的是 Electron 外壳、登录、诊断、配置与工作台框架，不宣称已经重写全部 EAS 业务客户端；财务、供应链等真实业务页面需要继续接入 EAS 数据/服务接口。

## 安全说明

Linux 密码通过系统 Keyring/Secret Service 读取；Windows 密码使用当前用户作用域的 DPAPI 加密存储。配置、日志及界面中不保存明文密码。

0.28.0 使用新的应用身份；首次启动会在新用户数据目录尚无配置时，自动从旧 `eascloud-rpa-console` 用户数据目录迁移配置、备份和窗口状态。实际运行目录以应用“诊断/路径”信息为准。仓库中的 `config.example.yaml` 仅含虚构示例。

0.30.0 继续复用该用户数据目录，避免包装形态变化导致账号、客户端和凭据引用看起来“丢失”。EAS 连接配置写入的是客户端原有 `set-client-env.sh`，不是复制一套平行配置。

## 历史版本

已从旧发布包与 Windows 测试快照中恢复历史版本。Git 中保留 `v0.13.0` 至 `v0.23.0` 的可证明历史版本，其中 `v0.21.2-windows-test` 为独立 Windows 实机测试快照；`v0.24.x` 建立跨平台适配层，`v0.25.0` 完成平台实现隔离，`v0.26.0` 完成两轮独立验收，`v0.26.1` 修复响应式布局，`v0.27.0` 引入多 EAS 客户端一等模型、备注管理与旧配置自动迁移，`v0.27.1` 让最大化/超宽窗口真正流式扩展并统一 EAS 图标，`v0.28.0` 收拢 renderer 桌面服务边界、增加运行时间线与脱敏诊断包，同时增加 Linux AT-SPI 控件级只读探针并强化 Swing Agent 语义控件选择；`v0.30.0` 收拢为统一的 Electron/RPA 工作台形态；`v0.34.0` 更名 Enterprise Login Hub，产出三平台交叉构建包，并剥离了源码中的里程碑标签注释。

恢复版本的证据、分支设计和本地发布包归档位置见 [`docs/RECOVERED_HISTORY.md`](docs/RECOVERED_HISTORY.md)。

用户提供的 Windows 0.21.2 正式安装包静态解包与源码一致性校验见 [`docs/WINDOWS_0.21.2_INSTALLER_ANALYSIS.md`](docs/WINDOWS_0.21.2_INSTALLER_ANALYSIS.md)。

```bash
git tag --list --sort=version:refname
git log --oneline --decorate history/recovered-release-snapshots
```

## 测试

```bash
npm test
npm run check
npm run acceptance
```


## 0.26.0 独立验收

- 工程纪律：[`docs/ACCEPTANCE_BROOKS.md`](docs/ACCEPTANCE_BROOKS.md)
- 产品体验：[`docs/ACCEPTANCE_PRODUCT.md`](docs/ACCEPTANCE_PRODUCT.md)
- 最终勾选清单：[`docs/ACCEPTANCE_CHECKLIST.md`](docs/ACCEPTANCE_CHECKLIST.md)
- 0.26.1 窗口响应式验收：[`docs/RESPONSIVE_ACCEPTANCE_0.26.1.md`](docs/RESPONSIVE_ACCEPTANCE_0.26.1.md)

## 0.27.0 多客户端验收

- 多客户端数据模型：[`docs/MULTI_CLIENT_MODEL.md`](docs/MULTI_CLIENT_MODEL.md)
- Brooks 工程轮：[`docs/ACCEPTANCE_BROOKS_0.27.0.md`](docs/ACCEPTANCE_BROOKS_0.27.0.md)
- Jobs 产品轮：[`docs/ACCEPTANCE_PRODUCT_0.27.0.md`](docs/ACCEPTANCE_PRODUCT_0.27.0.md)
- 发布勾选清单：[`docs/ACCEPTANCE_CHECKLIST_0.27.0.md`](docs/ACCEPTANCE_CHECKLIST_0.27.0.md)

## 0.27.1 大窗口与图标验收

- 大窗口流式布局与用户指定桌面图标：[`docs/RESPONSIVE_ICON_ACCEPTANCE_0.27.1.md`](docs/RESPONSIVE_ICON_ACCEPTANCE_0.27.1.md)

## 0.28.0 可诊断架构与自动化可靠性验收

- Brooks 工程轮：[`docs/ACCEPTANCE_BROOKS_0.28.0.md`](docs/ACCEPTANCE_BROOKS_0.28.0.md)
- Jobs 产品轮：[`docs/ACCEPTANCE_PRODUCT_0.28.0.md`](docs/ACCEPTANCE_PRODUCT_0.28.0.md)
- 发布勾选清单：[`docs/ACCEPTANCE_CHECKLIST_0.28.0.md`](docs/ACCEPTANCE_CHECKLIST_0.28.0.md)
- AT-SPI 控件级探针与 Swing Agent 语义选择：[`docs/AUTOMATION_ACCEPTANCE_0.28.0.md`](docs/AUTOMATION_ACCEPTANCE_0.28.0.md)
- 诊断中心宽屏：[`docs/screenshots/v0.28.0/diagnostics.png`](docs/screenshots/v0.28.0/diagnostics.png)
- 诊断中心窄屏：[`docs/screenshots/v0.28.0/diagnostics-narrow.png`](docs/screenshots/v0.28.0/diagnostics-narrow.png)
