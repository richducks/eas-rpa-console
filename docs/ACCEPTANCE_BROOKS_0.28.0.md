# 0.28.0 工程验收：Brooks 工程纪律

本轮不追求换技术栈，也不把通用 RPA 平台能力塞进项目。目标是收紧边界、让运行状态可解释、让失败信息可安全带走，同时保留已经验证的 EAS 自动登录后端。

## 1. 架构与边界

- [x] `src/renderer/app.js` 不再直接访问 `window.easDesktop`；所有 preload bridge 调用通过 `src/renderer/desktop-api.js` 收口。
- [x] 运行阶段状态由 `src/renderer/run-state.js` 独立维护，视图消费快照，不把阶段推导继续散落到按钮逻辑中。
- [x] `src/core/diagnostics.js` 只负责诊断快照、脱敏与 ZIP 序列化；Electron 保存对话框和 IPC 保留在主进程。
- [x] 原有 `src/platform/*` OS 边界保持不变；Linux AT-SPI 探针通过平台适配器接入，没有把 Linux 实现泄漏到 renderer。
- [x] AT-SPI 当前只做只读控件探测，实际登录继续使用 Java Swing Agent，避免未经 EAS 实机证明的新后端接管生产输入。
- [x] 没有引入 React、Robot Framework、FlaUI 或新的压缩依赖；0.28.0 是边界重构和可观测性增强，不是技术栈迁移。

## 2. 复杂度控制

- [x] Renderer 服务层是薄代理，不复制 IPC 规则，也不新增第二套配置模型。
- [x] 运行事件仍使用现有 runner 协议，只增加 `attempt / maxAttempts` 和只读控件探针阶段，没有建立平行任务引擎。
- [x] ZIP 使用最小 STORE 容器实现，避免仅为五个小型诊断文件增加运行时依赖。
- [x] 诊断日志只读取当前结构化日志文件尾部，默认最多 200 条 / 256 KiB，不扫描全部历史日志。
- [x] 运行时间线限制近期事件与 run 数量，避免长时间运行导致 renderer 状态无界增长。
- [x] Swing Agent 的用户名选择优先标签关联、组件名、ToolTip 和 AccessibleName；语义不足时才保留兼容策略。

## 3. 失败恢复与隐私

- [x] 原有 runId 进程回收、停止、凭据 finally 清理与有限重试逻辑保持不变。
- [x] 重试上下文由 coordinator 显式传给 runner；未知错误仍不会默认重试。
- [x] AT-SPI 探针失败或控件树不完整不会阻断登录，而是记录诊断事件并继续走 Swing Agent。
- [x] 诊断包不读取系统凭据值；配置只输出“凭据引用是否配置”的布尔状态。
- [x] 用户名、主机名、密码/secret/token/credential 类字段被脱敏；账号、客户端与数据中心标识使用别名。
- [x] 用户主目录路径替换为 `~` / `[USER]` 表示；诊断包不输出密码明文。
- [x] 导出取消不会写文件；成功导出后只记录大小与 SHA-256，不把诊断内容重新写回日志。

## 4. 自动验证

- [x] `npm test`：46 项，45 通过，0 失败，1 项 Windows DPAPI 实机测试在 Ubuntu 跳过。
- [x] 新增诊断脱敏与 ZIP 结构测试。
- [x] 新增运行时间线阶段收束、重试历史与当前 run 状态测试。
- [x] 新增 Linux AT-SPI 探针接入与 Swing Agent 语义选择相关回归测试。
- [x] `unzip -t` 对实际生成的诊断包通过，确认不是只验证魔数的伪 ZIP。
- [x] `npm run check` 覆盖新增 core/renderer 文件。
- [x] `npm run acceptance` 增加 renderer 服务边界、时间线、诊断导出与 AT-SPI/Swing Agent 约束。
- [x] `npm run build:web` 通过，新服务脚本已进入 Web 预览构建。
- [x] 本轮前段的 Linux Electron 宽屏与窄屏诊断页面已完成布局截图验收，窄屏无横向溢出。
- [x] 最终代码完成 Linux 宿主检查，并通过本地 electron-builder 生成 `Enterprise-Login-Hub-0.28.0` AppImage、Deb 与 `linux-unpacked/enterprise-login-hub`。
- [x] 桌面图标已替换为无 EAS/金蝶文字和蝴蝶标识的中性登录图标，并在 acceptance 中锁定旧图标 SHA-256 防回归。
- [ ] 中性品牌收口后的打包版 GUI 截图冒烟仍待可用 GPU/桌面会话环境复验；当前自动化环境启动后因 Chromium GPU 子进程不可用而超时。

## 5. 本轮刻意不做

- 不做拖拽流程设计器、插件商城、远程机器人集群或通用 RPA DSL。
- 不把 `app.js` 一次性重写成 React；本轮先建立稳定服务/状态边界，后续再按真实复杂度拆视图。
- 不把 FlaUI/pyjab 直接塞进发行包；Windows UIA/JAB 适配器应在 EAS 实机证据充分后独立推进。
- 不宣称 Windows/macOS 安装包已验证；本轮本机只完成 Linux 开发/构建证据。

结论：0.28.0 的主要收益不是“多几个按钮”，而是失败过程开始具备可观察、可携带、可脱敏的工程边界，并为后续控件级适配建立只读证据链，同时没有破坏 0.27.x 的多客户端模型和平台隔离。
