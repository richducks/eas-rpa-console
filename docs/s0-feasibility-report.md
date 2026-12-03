# S0 三平台可行性调查报告

- 日期：2026-12-03
- 基线：正式仓库 kingdee-eas-rpa v0.30.0 @ 00f5e20f（隔离 worktree refactor/baseline）
- 方法：只读源码扫描（docs/s0-platform-dependency-map.md）+ 金蝶官方社区/公开资料检索 + 本机实测（Linux）
- 对应任务：S0-06（EAS 客户端跨平台兼容性）、S0-07（Java 运行时与 Agent Attach）、S0-08（三平台测试环境）

## 1. 结论概览

| 维度 | Windows | Linux | macOS |
|---|---|---|---|
| EAS 客户端可得性 | 官方主流目标（exe 安装器，捆绑 clientjdk） | 官方有发行包（含信创：统信 UOS+海光实测案例），需自备 JDK | 无官方客户端，仅社区变通方案（功能残缺） |
| 客户端捆绑 Java | clientjdk 目录：EAS ≤8.2=JDK 1.6(32位)，≥8.5=JDK 1.8 | 自备 JDK 1.8（安装时显式传入） | 社区方案 JDK 1.7/1.8，部分模块损坏 |
| Swing Agent 字节码兼容 | major=52 ✓ JDK 1.8；✗ JDK 1.6 | major=52 ✓ JDK 1.8；✗ JDK 1.6 | major=52 ✓ JDK 1.8（理论）；未验收 |
| Attach 路径现状 | 客户端 JDK + tools.jar 启动 AttachHelper（实测代码路径） | 同左（tools.jar 仅 JDK 有，JRE 缺失即失败） | 同为 POSIX 路径，代码存在，未验收 |
| 凭据存储 | keytar → Windows 凭据管理器（可用） | keytar → Secret Service（libsecret；allowSecretTool 分支） | keytar → Keychain（可用，代码明确声明） |
| 窗口/UI 自动化 | windows.js 有实现（14 处平台命中），未在本轮实机验证 | AT-SPI 只读探针 + Swing Agent；Wayland 下 AT-SPI 可用性待实机验证 | 明确未实现：findLoginWindow→null，能力矩阵标注"未验收" |
| 构建/打包 | electron-builder nsis ✓（需 Windows 主机） | AppImage/deb/dir ✓（本机可验证） | dmg x64+arm64 配置 ✓（需 macOS 主机） |
| 本轮测试环境 | 无 Runner（阻塞项） | 本机：Wayland 会话 + XWayland，OpenJDK 11.0.33（javac 在位） | 无 Runner（阻塞项） |
| S0 判定 | **主目标（P0 端到端宣称需实机）** | **可行，自动化受 AT-SPI/Wayland 约束** | **实验性（仅凭据+启动，S1 需补 Accessibility API）** |

## 2. EAS 客户端跨平台事实（公开来源，2026-12-03 检索）

1. 金蝶官方社区：EAS 客户端下载地址「包含各种操作系统」（含信创），入口 https://www.kdeascloud.com/products/download（vip.kingdee.com/article/683331991751677440）。
2. Linux（信创）实装案例：EAS Cloud 861 客户端在统信 UOS + 海光（x86_64）安装，客户端不含自带 JDK，需自行下载 Linux 版 JDK 并在安装时传入（vip.kingdee.com/article/266146655949546240）。
3. Windows 客户端目录结构：`eas/client/bin/client.bat` + `set-url.bat`（更新参数），与本仓库 eas-connection-settings / launcher 设计吻合（vip.kingdee.com/article/257078810330705152）。
4. 客户端 JVM 版本分界：EAS ≤8.2 使用 32 位 JDK 1.6（堆上限 1024m）；8.5 起客户端支持 JDK 1.8（推荐 1024~2048m）；社区提供 clientjdk1.8 替换包（vip.kingdee.com/article/897788303775086848、523821219431334144）。
5. macOS：无官方客户端；社区方案依赖 JDK 1.7（≤macOS 10.15）/1.8（Big Sur 部分模块不可用），属变通而非支持矩阵（vip.kingdee.com/article/170014）。
6. 鲲鹏/ARM 信创客户端可得性未证实 —— 需在正式环境确认下载页实际产物清单。

## 3. Java 运行时与架构

- 目标 JVM：JDK 1.6（EAS ≤8.2）与 JDK 1.8（EAS ≥8.5）。两者均为 HotSpot，Attach 协议一致。
- 现有产物：`build/java/attach-helper.jar`（892B）、`build/java/datacenter-agent.jar`（6473B），全部类文件 major=52（Java 8）。
- 推论 A：**现产物只能装入 JDK 1.8+ 客户端 JVM**。EAS ≤8.2（JDK 1.6，class file ≤50）无法加载 → 若客户环境存在 8.2 及以下版本，S1 必须以 `--release 7`（或更低）重编 Agent 或划定"仅支持 EAS ≥8.5"的兼容底线。
- 推论 B：AttachHelper 以客户端 JDK 启动并把 `javaHome/lib/tools.jar` 拼入 classpath（src/core/login-automation.js:29）——JDK 才有 tools.jar；若客户端装的是 JRE-only，此路径失败。备选方案：用本应用携带的现代 JDK（jdk.attach 模块）跨版本 attach 到 1.8 目标 JVM（HotSpot attach 协议稳定），S1 应实现并测试双模式。
- Attach 约束（通用）：attacher 与目标 JVM 须同用户、同架构、同主机；Windows 走命名管道、Linux 走 /tmp/.java_pidNNN、macOS 原生实现——均无需额外系统权限，但跨用户（如管理员拉起 EAS、普通用户跑 RPA）不可行，进程所有权校验（S2-04）因此成为前置。
- 本机工具链：OpenJDK 11.0.33.1 + javac 在位 → 可本地重编 Agent（A5 范围内）。注意 javac 11 最低 `--release 7`，如需 major≤50（Java 6）须另备旧编译器。

## 4. Agent Attach 实现现状（src/automation/java/）

- AttachHelper.java：`VirtualMachine.attach(pid)` → `vm.loadAgent(agentJar, controlPath)`，标准 Attach API，无字节码改写（Can-Redefine/Retransform=false）。
- DataCenterAgent.java（agentmain）：
  - 控件识别：遍历 `Window.getWindows()`，JTextField/JPasswordField/JComboBox 类型收集；用户名用 `JLabel.getLabelFor()` 显式关联优先，语义兜底；密码框按可见+可用过滤——与验收脚本断言一致。
  - 填充后 `Arrays.fill(password,'\0')` 清零内存，输出结果走 Base64 文件（脱敏意识存在）。
- 已确认风险（与 00-审计 RSK-01 一致）：登录凭据经**临时 control.txt（Base64 编码，非加密）**传入目标 JVM，密码在目标进程内存与临时文件短暂存留。S2-02 需改造（内存管道/即时删除/权限收紧 0600 等），本报告仅登记。

## 5. 原生自动化栈现状

- Linux：`probe_atspi_controls.py`（只读探针）+ platform/linux.js（54 处平台命中，最重适配器）。**Swing 应用暴露 AT-SPI 树依赖目标 JVM 的 Java Access Bridge / java-atk-wrapper 且需在客户端 JRE 开启 accessibility**——未实测，是 Linux 端最大未知项；X11 与 Wayland 需分别实测（05-矩阵要求）。
- Windows：windows.js 存在平台实现，但本轮无实机验证，UI Automation/Job Object 声明等级全部维持"未验收"。
- macOS：适配器诚实声明——凭据 ✓（Keychain via keytar）、进程启动=实验、窗口自动化=未实现（WINDOW_HIDE_UNSUPPORTED）。S1 需引入 AXUIElement（Accessibility API）并处理系统权限引导（S1-09）。

## 6. 三平台测试环境盘点

| 环境 | 状态 |
|---|---|
| Linux X11 | 未就绪（本机为 Wayland 会话，XWayland 可近似 X11 路径，需真 X11 会话复核） |
| Linux Wayland | 本机原生会话（XDG_SESSION_TYPE=wayland，WAYLAND_DISPLAY=wayland-0）✓ 可承担首轮验证 |
| Windows 实机 | 无。CI Runner 需求：windows-latest + JDK 8 + EAS 客户端样例 |
| macOS 实机 | 无。CI Runner 需求：macos-latest + JDK 8；Swing/AX 权限自动化 |
| 结论 | S1-08 三平台 CI 矩阵为硬依赖；无 Runner 前禁止宣称任何平台"验收通过" |

## 7. 风险与债务登记（新增/确认）

| 编号 | 内容 | 等级 | 去向 |
|---|---|---|---|
| RSK-01(确认) | 凭据经临时 control.txt（Base64）传递 | 高 | S2-02 |
| RSK-09(新) | Agent/Helper 字节码 major=52，EAS ≤8.2（JDK 1.6）不可装载 | 高 | S1 Agent 兼容策略（ADR-0004） |
| RSK-10(新) | AttachHelper 依赖客户端 JDK 的 tools.jar，JRE-only 客户端失败 | 中 | S1 双模式 Attach |
| RSK-11(新) | Swing→AT-SPI 暴露依赖客户端 JVM accessibility 配置，未实测 | 高（Linux） | S3 Linux 实机 |
| RSK-12(新) | keytar 上游已归档（Microsoft），新 Electron ABI 兼容风险；本机 Node 加载正常 | 中 | S2-03 存储适配层评估 |
| RSK-13(新) | macOS 适配器窗口自动化缺位 + Accessibility 权限引导未设计 | 中 | S1-09 |
| RSK-14(新) | 无 Windows/macOS 实机/Runner，跨平台声明受限 | 流程 | S1-08 |
| 环境债务 | electron 二进制下载受网络影响（本次 postinstall 未生效，人工触发中）；1 critical/4 high npm 漏洞（含 devDependencies 链） | 中 | S2 依赖审计 |

## 8. 需决策/实机确认的问题

1. 客户端兼容底线：是否将"仅支持 EAS ≥8.5（JDK 1.8 客户端）"写为正式支持边界？（影响 S1 Agent 编译策略）
2. 信创 Linux（UOS/麒麟）是否列为正式支持目标（影响 S4 认证范围与测试资源）。
3. Windows/macOS Runner 来源（本地实机 or 云 CI）与可用时间。
4. 真实 EAS 客户端测试样例（版本+服务端地址）何时提供——Attach/AT-SPI/UIA 全部需要实机闭环。
