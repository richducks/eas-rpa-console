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

- 状态：提议（待用户决策 S0 开放问题 1）
- 背景：预构建 jar 全部 major=52，只能装入 JDK 1.8+；EAS ≤8.2 客户端为 JDK 1.6（32 位）；javac 11 最低 --release 7，产出 major=51 无法装入 JDK 1.6（major≤50 需旧编译器）。
- 决策（提议）：正式支持矩阵起步为"客户端 JVM ≥ JDK 1.8（EAS ≥8.5）"；如需覆盖 8.2 及以下，S1 用旧工具链另出 major=50 兼容构建并单独验收。
- 后果：边界清晰、测试矩阵收敛；代价是放弃极老旧 EAS 站点（需用户确认实际客户版本分布）。
