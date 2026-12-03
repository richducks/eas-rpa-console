# S1-06 Java Agent 可行性原型报告（2026-12-03）

对应路线图 S1-06：验证对目标 JVM 可附加、可读取 Swing 组件树、可执行受控操作。本原型全部使用本机模拟进程（Xvfb 虚拟显示），未接触真实 EAS。

## 复现方式

```bash
cd prototype/java-agent && ./run-prototype.sh
```

退出码 0 = 原型通过；2=编译失败、3=Attach 失败、4=断言失败。

## 组成

| 文件 | 角色 | 编译基线 |
|---|---|---|
| `src/easrpa/MockEasLogin.java` | 模拟 EAS 登录窗口（JFrame + JComboBox/JTextField/JPasswordField/JButton） | `--release 8`（major 52，对齐 EAS JDK 1.8） |
| `src/easrpa/TreeDumpAgent.java` | AgentMain：EDT 上读取全部顶层窗口 Swing 组件树 → JSON；按参数执行受控操作 | `--release 8` |
| `src/easrpa/AttachDriver.java` | Attach 驱动（对应真实工程 easrpa.AttachHelper 角色，`com.sun.tools.attach` API） | JDK 11（jdk.attach 模块，无 tools.jar） |
| `run-prototype.sh` | 构建 + Xvfb 启动 + Attach + 断言（树完整性、受控操作生效、无 Agent 错误） | — |

## 实测结果（2026-12-03，本机）

- `ATTACHED_AND_LOADED pid=2711496`：attach API → loadAgent → agentmain 成功。
- 组件树：完整 JSON（17 组件），含 `JComboBox`、`JTextField`、`JPasswordField`、`JButton(text=登录)`，窗口标题 `EAS 登录`，各节点 enabled/showing/text 就绪。
- 受控操作：`SET_TEXT:JTextField=alice`、`SET_TEXT:JPasswordField=***`（日志脱敏）、`SET_COMBO:生产中心`、`CLICK:登录`——全部在目标 JVM 内执行。
- 生效证据：目标进程自身的 ActionListener 写出状态文件 `LOGIN\talice\t生产中心\ttrue`（密码非空 true），证明操作真实生效而非仅返回成功。
- `errors: []`。

## 已验证结论

1. 同版本 JVM（OpenJDK 11 → OpenJDK 11）Attach + Agent 加载 + EDT 组件树读取 + 受控操作链路可行。
2. Agent 与目标应用按 `--release 8` 编译可被 JDK 11 JVM 正常加载运行。
3. 状态文件回写验证了"操作确实发生"，符合"不把理论可行当通过"的要求。

## 未验证 / 平台差异记录

| 项 | 状态 | 说明 |
|---|---|---|
| JDK 1.8 目标 JVM Attach | **未验证** | 本机仅有 OpenJDK 11 且为 headless 变体；Agent 字节码 major 52 满足 JDK 8 加载条件，但需真实 EAS（≥8.5）或 JDK 8 运行时实测 |
| 跨版本 Attach（新工具 → JDK 8 JVM） | **未验证** | 与上一条合并验证 |
| Windows 真机（真实 EAS + UIA 后备） | **未验证** | 缺实机；S1-07 契约测试已在 CI 矩阵原生运行 |
| Linux 真实 EAS 客户端 | **未验证** | 无真实 EAS 样例（待确认假设） |
| headless JVM 环境差异 | 已解决（本机） | 系统 OpenJDK 11 缺 `libawt_xawt.so`；用 `apt-get download openjdk-11-jre` + `dpkg-deb -x` 本地解包覆盖 GUI 库（不做系统安装），脚本内自动处理 |
| MetalComboBoxButton | 已验证的坑 | `MetalComboBoxButton` 继承 `JButton`，按钮搜索必须过滤，否则受控点击落在组合框按钮上（已固化为 TreeDumpAgent 过滤逻辑） |
| JDK 9+ 无 tools.jar | 已验证 | `com.sun.tools.attach` 在 `jdk.attach` 模块；真实 EAS（JDK 8 目标）仍需 tools.jar 或降级编译驱动 |

## 对 S2 的输入

- Agent 主路径机制可行；S2 按本原型结构实现真实 `easrpa.AttachHelper`/`easrpa.TreeAgent`。
- 组件定位需按文本+类型过滤并排除合成组件（ComboBoxButton/CellRendererPane/UIResource）。
- 附件参数协议沿用 `outputPath|args...` 管道分隔；结果 JSON 结构可复用 S1-05 AutomationResponse。
