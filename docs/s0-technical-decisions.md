# 技术决策记录（ADR）— S0 阶段

格式：每条 ADR 含 状态/背景/决策/后果。本文件为规划文档《04-实施记录》中"技术决策记录"交付物的工程正文；规划档案侧同步登记索引。

## ADR-0001 保留 Electron + Node.js + Java Swing Agent + Python 探针技术栈

- 状态：已接受（S0，2026-12-03）
- 背景：Goal 约束保留现栈；S0 扫描证实 `src/platform/{index,windows,linux,macos,generic}.js` 平台层骨架、`src/automation/java`（AttachHelper+DataCenterAgent）、`src/automation/probe_atspi_controls.py` 均已成型，electron-builder 三平台构建目标（linux AppImage/deb、win nsis、mac dmg x64+arm64）已配置，验收脚本强制 `process.platform` 仅存在于平台入口。
- 决策：不迁移 Tauri/其他框架；以现有骨架为 S1 Platform Ports 演进基线。
- 后果：避免整栈重写风险；代价是继承 Electron 体积与 keytar 等原生依赖的维护责任（RSK-12）。

## ADR-0002 以隔离 worktree 承载重构，基线 00f5e20f / refactor/baseline

- 状态：已接受（S0，2026-12-03，用户批准）
- 背景：原仓库存在 2 项未提交文档修改与 1 个既有 stash，必须保护；正式仓库 main 与 origin 同步（ahead 4/behind 0）。
- 决策：`git worktree add kingdee-eas-rpa-refactor 00f5e20f -b refactor/baseline`；重构提交只发生在 worktree；原仓库在本阶段只读。回滚：`git worktree remove` + `git branch -D refactor/baseline`。
- 后果：原仓库零改动（已实测）；重构历史与正式历史天然隔离，S4 认证后再议合流。

## ADR-0003 平台适配器以现有 src/platform 骨架演进，macOS 补 Accessibility，Linux 双会话验证

- 状态：已接受（S0，2026-12-03）
- 背景：linux.js 为最重适配器（AT-SPI 探针集成），windows.js 有实现但无实机，macos.js 明确缺窗口自动化；acceptance-check.js 已强制核心层无平台词（powershell/secret-tool/Atspi 等禁令）。
- 决策：S1 不重写适配层，按"Ports 契约（S1-07）→ 各平台补齐"推进；macOS 引入 AXUIElement，Linux X11/Wayland 分别探测；Domain/Application 层继续禁用 process.platform。
- 后果：迁移成本最小；macOS 短期内只能维持"实验"声明，需在能力矩阵如实标注。

## ADR-0004 Java Agent 兼容底线：先支持 JDK 1.8 客户端（EAS ≥8.5），JDK 1.6 支持待决策

- 状态：已接受（S1，2026-12-03 用户批复「按照方案执行」采纳提议）
- 背景：预构建 jar 全部 major=52，只能装入 JDK 1.8+；EAS ≤8.2 客户端为 JDK 1.6（32 位）；javac 11 最低 --release 7，产出 major=51 无法装入 JDK 1.6（major≤50 需旧编译器）。
- 决策（提议）：正式支持矩阵起步为"客户端 JVM ≥ JDK 1.8（EAS ≥8.5）"；如需覆盖 8.2 及以下，S1 用旧工具链另出 major=50 兼容构建并单独验收。
- 后果：边界清晰、测试矩阵收敛；代价是放弃极老旧 EAS 站点（需用户确认实际客户版本分布）。

## ADR-0005 执行架构：Local Executor 单机为主，Java Agent 主路径 + 原生辅助功能后备

- 状态：已接受（S1，2026-12-03，用户批复「按照方案执行」）
- 背景：Goal 允许 Local/Remote 两种执行模式；Remote Executor 部署属 B 类（未授权）；S0 可行性确认单机本地执行链路完整（Agent Attach → Swing 操作 → Python AT-SPI 探针）。
- 决策：
  1. S1 仅实现 Local Executor；Remote Executor 不部署、不实现传输层，仅在 Platform Ports 与 Automation Backend 契约中预留 `executionMode` 字段（`local`/`remote`），为未来扩展留位。
  2. 自动化主路径 = Java Swing Agent（Attach 到 EAS JVM 读取组件树并受控操作）；后备路径 = 原生辅助功能 API（Windows UIA / macOS AX / Linux AT-SPI），当 Agent 不可用（JDK 1.6 客户端、Attach 失败）时按能力矩阵降级并给出原因码。
  3. 支持范围：Windows 为主目标；Linux 可行（X11/Wayland 分开验收）；macOS 实验（无官方 EAS 客户端，仅凭据+启动）；客户端 JVM 底线 JDK 1.8（ADR-0004）。
- 后果：架构收敛到单机链路，S1 契约无需分布式复杂性；代价是 Remote 场景（无人值守集中执行）延后，能力矩阵必须显式声明不支持而非静默降级。
