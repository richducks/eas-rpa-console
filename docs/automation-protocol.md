# Java Agent 自动化协议

状态：v2 传输已落地（S2-02）；取消/错误码统一与超时表由 S2-13 继续完善。本文是 Node 主进程与目标 JVM 内 `easrpa.DataCenterAgent` 之间的唯一协议依据，两端代码变更必须同步更新本文。

## 1. 参与方

```
Node 主进程 ──spawn──▶ AttachHelper JVM ──attach API──▶ 目标 JVM（EAS 客户端）内的 DataCenterAgent
   │                        │                                   │
   └── 控制文件（密文）+ 密钥（环境变量）                                └── 结果文件（状态码）
```

- **Node 主进程**：`src/core/login-automation.js` 封装指令、`src/automation/control-transport.js` 加密。
- **AttachHelper**（`build/java/attach-helper.jar`，由 clientjdk 的 java 启动，字节码 major 52 = JDK 8）：解密控制文件后立即删除，再调用 `VirtualMachine.loadAgent(agentJar, payload)`。
- **DataCenterAgent**（`build/java/datacenter-agent.jar`，在目标 JVM 内执行）：解析载荷，在 EDT 上操作 Swing 组件，把状态码写回结果文件。
- **结果文件**只含状态码，不含凭据。

## 2. 控制指令格式（与传输版本无关）

每条指令是若干文本行，`\n` 分隔，首行为命令名；路径和字段一律 UTF-8 → Base64，避免路径中的中文/空格破坏行结构。

| 命令 | 行格式 | 语义 |
|---|---|---|
| `LOGIN` | `LOGIN` / base64(结果文件路径) / base64(数据中心) / base64(用户名) / base64(密码) | 选择数据中心、填写账号密码、点击登录 |
| `VERIFY_LOGIN` | `VERIFY_LOGIN` / base64(结果文件路径) | 检查登录是否完成 |
| 其他（如数据中心发现） | `<任意非 LOGIN/VERIFY_LOGIN>` / base64(结果文件路径) | 枚举可见 JComboBox 项，逐行输出 base64(项文本)；无下拉框输出 `ERROR:COMBO_NOT_FOUND` |

## 3. 结果码

| 结果码 | 含义 | Node 侧处理 |
|---|---|---|
| `SUBMITTED` | 已点击登录按钮 | 进入 VERIFY 轮询 |
| `LOGIN_SUCCEEDED` | 所有显示中的窗口都没有可见的密码框（登录表单已关闭或隐藏） | 成功返回 |
| `LOGIN_PENDING` | 某个显示中的窗口仍带可见密码框（"登录中"状态下按钮/密码框可能被禁用，不以此判定） | 继续轮询 |
| `ERROR:LOGIN_REJECTED` | 界面出现密码错误类提示 | 永久失败，提示用户修改密码 |
| `ERROR:DATACENTER_NOT_FOUND` / `COMBO_NOT_FOUND` / `USERNAME_FIELD_NOT_FOUND` / `PASSWORD_FIELD_NOT_FOUND` / `LOGIN_BUTTON_NOT_FOUND` | 表单尚未就绪或结构不符 | 瞬态错误，在启动超时内重试 |
| `ERROR:DATACENTER_VERIFY_FAILED` / `USERNAME_VERIFY_FAILED` | 写入后读回不一致 | 永久失败 |
| `ERROR:<异常类名>` | Agent 内部异常 | 永久失败 |

## 4. 传输版本

### v1 —— 明文文件（仅限无凭据指令）

AttachHelper 以无 `EAS_CONTROL_KEY` 环境变量启动时：`args[2]` 为明文控制文件路径，原样透传给 Agent，Agent 自行读盘。结果写回**控制文件路径本身**（历史行为）。数据中心发现（`src/core/datacenter-discovery.js`）仍使用此模式，不含凭据。

### v2 —— 加密传输（所有含凭据指令必须使用）

1. Node 为每条指令生成一次性 32 字节 AES-256-GCM 密钥和 12 字节 IV；
2. 控制文件内容为 `[12 字节 IV][密文][16 字节 GCM 标签]`，文件权限 0600，位于 `mkdtemp` 私有目录，文件名 `control-<随机>.bin`；
3. 密钥以十六进制放在 AttachHelper 子进程环境变量 `EAS_CONTROL_KEY` 中（不进命令行、不写文件、不打日志）；
4. AttachHelper 解密并**校验 GCM 标签**后立即删除控制文件，把明文以 `v2:` 前缀作为 `loadAgent` 参数传入目标 JVM——明文只存在于两个 JVM 的内存与 attach 通道；
5. Agent 检测到 `v2:` 前缀即内联解析，结果写回指令中声明的结果文件路径（控制文件已不存在）。

安全属性与边界：

- 磁盘上任何时刻都没有密码或其 Base64；进程崩溃残留的只有无效密文。
- 密钥错误或密文被篡改时 GCM 校验失败，AttachHelper 以非零退出，**不会**回退到 v1。
- 同用户进程仍可通过 `/proc/<pid>/environ` 或进程内存读取密钥/明文——这与读取 Node 主进程内存属于同一信任边界，不在本协议防护范围内。
- AttachHelper 只继承白名单系统变量 + `EAS_CONTROL_KEY`（S2-06），保证各平台 java 可执行文件所需系统变量不缺失且不携带主进程无关秘密。

## 5. 超时、重试与取消

| 环节 | 参数 | 默认 | 位置 |
|---|---|---|---|
| 单次 AttachHelper 执行 | `timeoutMs` | 15 s | `login-automation.js` |
| 等待登录表单就绪 | `global.startup_timeout_seconds` | 配置 | `config.js` |
| 等待登录完成 | `global.login_timeout_seconds` | 配置 | `config.js` |
| 轮询间隔 | `global.poll_interval_seconds`，下限 250 ms（表单）/ 500 ms（验证） | 配置 | `login-automation.js` |

- 瞬态错误在对应超时内重试，每次重试重新加密生成新的控制文件与密钥；
- 永久错误立即失败；
- 每次重试前检查 `isCancelled()`，取消时抛出 `TASK_CANCELLED`，`finally` 清理整个临时目录。

## 6. 兼容性与构建

- 两端 jar 必须同时重建：`javac -source 8 -target 8 -encoding UTF-8 -d build/java/classes src/automation/java/*.java`，再分别 `jar cfm datacenter-agent.jar src/automation/java/agent-manifest.mf -C build/java/classes easrpa/` 与 `jar cf attach-helper.jar -C build/java/classes easrpa/AttachHelper.class`。
- `javac --release 8` 无法编译 `com.sun.tools.attach`（JDK 11 的 ct.sym 不含 tools.jar API），故使用 `-source/-target 8`；所用 API 在 JDK 8 中签名一致，字节码 major 52 已实测。
- 上述命令已固化为 `scripts/build-java.sh`：统一构建 `attach-helper.jar` / `datacenter-agent.jar` / `control-tree-probe.jar`（第三个见 §10）。
- 旧 Agent + 新 Node 不兼容（旧 Agent 把 `v2:` 载荷当路径）；新 Agent 同时支持 v1/v2，可先于 Node 升级。

## 7. 验证记录（2026-12-03，Linux，JDK 11 作为目标 JVM）

- 单元测试：`tests/control-transport.test.js`（往返、密文不含明文/Base64、篡改/错密钥失败、0600 权限）、`tests/login-automation.test.js`（密码不出现在临时文件/命令行/环境变量）。
- 端到端：哑目标 JVM + 真实 AttachHelper attach：v2 LOGIN/VERIFY 正确回写、密文文件在 attach 后已删除、v1 兼容路径可用、错误密钥非零退出、输出无密码。
- 未验证：JDK 1.8 目标 JVM（本机无 JDK 8）、Windows/macOS 实机、真实 EAS 窗口（B 类，待授权）。

## 8. 协议治理（S2-13）

### 8.1 版本与协商

| 项 | 值 | 定义处 |
|---|---|---|
| 协议版本 | `PROTOCOL_VERSION = 2` | `src/automation/control-transport.js` |
| 内联载荷前缀 | `v2:`（Node `INLINE_PAYLOAD_PREFIX` ≡ Java `AttachHelper.INLINE_PAYLOAD_PREFIX` ≡ `DataCenterAgent` 判定字面量） | 两端各自定义，由测试强制一致 |
| 密钥环境变量 | `EAS_CONTROL_KEY` | `control-transport.js` / `AttachHelper.java` |
| 指令行编码 | 每行 UTF-8 → Base64；多行以 `\n` 连接 | 两端 |

协商规则：Node 不做运行时握手，而是按**指令是否含凭据**选择版本——`LOGIN` / `VERIFY_LOGIN` 必走 v2（生成一次性密钥）；数据中心发现等无凭据指令走 v1。Agent 以 `v2:` 前缀自识别载荷类型，因此同一 Agent 可同时服务两种版本。

兼容矩阵：

| Node ＼ Agent | 旧 Agent（不识别 `v2:`） | 新 Agent（识别 `v2:`） |
|---|---|---|
| 旧 Node（只发 v1） | 可用（明文文件） | 可用（v1 兼容路径） |
| 新 Node（凭据指令走 v2） | **不可用**（`v2:` 载荷被当作路径） | 可用 |

升级顺序：先升级 Agent jar，再升级 Node；两端 jar 必须同时重建（见 §6）。

### 8.2 消息格式

| 方向 | 载体 | 格式 |
|---|---|---|
| Node → AttachHelper | 命令行 | `java -cp <helperJar> easrpa.AttachHelper <pid> <agentJar> <controlPath>`；密钥只经环境变量 |
| Node → AttachHelper | 控制文件 | v1：明文指令行；v2：`[12B IV][密文][16B tag]`（0600） |
| AttachHelper → Agent | `loadAgent` 参数 | v1：控制文件路径；v2：`v2:` + 明文指令行（仅在内存） |
| Agent → Node | 结果文件 | 单行状态：`SUBMITTED` / `LOGIN_SUCCEEDED` / `LOGIN_PENDING` / `ERROR:<CODE>`；发现指令输出多行 Base64 项文本或 `ERROR:COMBO_NOT_FOUND` |

指令行格式见 §2。所有字符串均为 UTF-8，再 Base64；Java 侧用 `UTF-8` 解码。

### 8.3 超时与取消

| 环节 | 超时来源 | 超时后行为 |
|---|---|---|
| AttachHelper 子进程 | `runTool({ timeoutMs: 15000 })` | 只结束该子进程（Node `execFile` 超时），记 `LOGIN_AGENT_ATTACH_FAILED` 或对应 `*_TIMEOUT` |
| Agent 在目标 JVM 内执行 | `SwingUtilities.invokeAndWait` 无内部超时 | 由上一行的子进程超时兜底；Agent 写回 `ERROR:<异常类名>` |
| 等待表单就绪 / 登录完成 | `global.startup_timeout_seconds` / `login_timeout_seconds` | 抛 `LOGIN_AUTOMATION_FAILED`（最后一次错误码）/ `LOGIN_VERIFY_TIMEOUT` |
| 取消 | Node 每轮询前检查 `isCancelled()` | 抛 `TASK_CANCELLED`，`finally` 清理临时目录；Agent 无取消原语，单次 attach 为原子操作 |

### 8.4 错误码登记

| 来源 | 规则 | 登记 |
|---|---|---|
| Agent 回写（`ERROR:` 后的标识） | 必须是 `src/core/status-model.js` 中 `agent: true` 的码，或 §3 列出的异常类名透传；`tests/agent-protocol.test.js` 强制 agent 码集合与 Agent 源码一致 | `DATACENTER_NOT_FOUND` `COMBO_NOT_FOUND` `USERNAME_FIELD_NOT_FOUND` `PASSWORD_FIELD_NOT_FOUND` `LOGIN_BUTTON_NOT_FOUND`（瞬态、可重试）；`LOGIN_REJECTED` `DATACENTER_VERIFY_FAILED` `USERNAME_VERIFY_FAILED`（永久，不重试） |
| Node 侧生成 | 必须在 status-model 登记 | `TASK_CANCELLED` `LOGIN_AGENT_ATTACH_FAILED` `LOGIN_AUTOMATION_FAILED` `LOGIN_VERIFY_TIMEOUT` `LOGIN_WINDOW_TIMEOUT` `EAS_JAVA_PROCESS_TIMEOUT` 等 |
| 未知码 | 运行期透传给上层，`codeEntry()` 标记 `unknown` | 不抛错；日志记录原码 |

### 8.5 变更流程

修改协议（版本、前缀、指令集、结果码、超时语义）必须同一提交内完成：更新 `control-transport.js` 常量 → 更新 `AttachHelper.java` / `DataCenterAgent.java` → 重建 `build/java/*.jar` → 更新本文档 → 更新 `tests/agent-protocol.test.js`（跨语言一致性）与 `tests/control-transport.test.js`、`tests/login-automation.test.js` → 跑端到端 harness。

## 9. 真实 GUI JVM 集成测试（S3-02 阶段 A，2026-12-03）

`tests/swing-agent-integration.test.js` 用仓库内已构建的 `attach-helper.jar` / `datacenter-agent.jar` 附着到一个真实 JVM——模拟 EAS 登录窗口 `src/automation/mock/MockEasLogin.java`（纯 Swing，行为与客户端一致：数据中心下拉框、用户名/密码框、"登录"按钮、点击后约 1 秒"登录中"、密码正确则关闭登录窗口并打开主控台、密码错误则显示"用户名或密码错误"并保留表单）。期望密码只经环境变量 `EASRPA_MOCK_PASSWORD` 进入目标 JVM，状态文件只记录用户名、数据中心与是否匹配。

前置条件（缺任一项整组跳过并给出原因）：Linux、`Xvfb`、带 GUI 库的 JDK（存在 `lib/libawt_xawt.so` 与 `bin/javac`；本机系统 OpenJDK 11 为 headless，测试会自动选用 `prototype/java-agent/build/jdk11`，或用 `EASRPA_TEST_JAVA_HOME` 指定）。

覆盖并已通过（6 项，约 8 秒）：

1. v1 明文协议枚举下拉框，得到 `EAS88 开发 / EAS90 测试 / EAS 生产`；
2. `xwininfo` + `xprop` 按标题找到登录窗口并经 `_NET_WM_PID` 确认归属目标 PID（AWT 窗口会设置 `_NET_WM_PID`，无 WM 的 Xvfb 下亦可）；
3. 错误密码：目标 JVM 显示"用户名或密码错误" → `ERROR:LOGIN_REJECTED` → Node 判为永久失败；
4. 正确密码：`LOGIN` → `SUBMITTED`，`VERIFY_LOGIN` 至少一次 `LOGIN_PENDING` 后 `LOGIN_SUCCEEDED`；
5. 登录成功后原 PID 的登录窗口已不存在，仅剩主控台窗口（Linux 默认的窗口关闭判定在真实 AWT 窗口上成立）；
6. Attach 失败（目标 PID 不存在）：每次附着立即失败，在启动超时内重试，最终 `LOGIN_AGENT_ATTACH_FAILED` 且 `details.reason` 保留 AttachHelper 给出的原因。

本轮由集成测试暴露并修复的问题：

- Agent 旧 `VERIFY_LOGIN` 把"登录按钮可用"当作进行中的必要条件，客户端在"登录中"期间禁用按钮时会被误判为 `LOGIN_SUCCEEDED`（模拟窗口点击后 0 ms 即"成功"，主界面尚未出现）。现只看是否存在可见密码框。
- `login-automation.js` 把 AttachHelper 非零退出的 `error.code`（execFile 的数值退出码）当成错误码向外抛，实际会抛出 `code: 1`；现归为 `LOGIN_AGENT_ATTACH_FAILED` 并记录原因首行。

Attach 失败与不兼容原因记录（本机实测，JDK 11 → JDK 11）：

| 场景 | AttachHelper stderr 首行 | 耗时 | 备注 |
|---|---|---|---|
| 目标 PID 不存在 | `java.io.IOException: 没有那个进程` | 立即 | 消息随 JVM locale 本地化，勿按文本匹配 |
| 目标是普通进程（非 JVM） | `AttachNotSupportedException: Unable to open socket file: target process doesn't respond within 10500ms or HotSpot VM not loaded` | ≈10.5 s/次 | 附着会向目标发 `SIGQUIT`，非 JVM 进程可能被终止；超时预算须按此估算 |
| 目标 JVM 读不到 `java.security` | `InternalError: Error loading java.security file` | — | 目标进程处于 C/POSIX locale 时出现；子进程环境白名单必须保留 `LANG`/`LC_ALL`（现有白名单已含） |

仍未验证：Windows/macOS 实机。JDK 1.8 目标 JVM 与真实 EAS 客户端组件树探测已于 2026-12-03 验证通过（见 §10）。

## 10. 只读组件树探测（S3-02 阶段 B，2026-12-03）

`ControlTreeProbe`（`build/java/control-tree-probe.jar`，与 §6 同为 major 52）是**诊断工具**：附着到目标 JVM，把所有显示中的 Swing 窗口组件树写成 JSON，用于在真实 EAS 客户端上确认控件结构、核对识别策略。不承担生产登录职责（生产走 §1–§8 的 DataCenterAgent 协议）。

- 只读约束：不点击、不聚焦、不修改任何组件，输出仅含静态属性；manifest 关闭 `Can-Redefine-Classes` / `Can-Retransform-Classes` 强化该承诺。
- 安全约束：`JTextComponent` 的文本内容（用户名/密码/版本号等）一律不落盘，`JPasswordField` 只输出 `password:true` 标记——即使界面残留已输入的密码也不会被导出。
- 输出 JSON 结构：顶层 `probeTime` / `jvm{javaVersion, javaVendor}` / `windows[]` / `truncated`；窗口含 `index, class, title, name, focused, bounds, root`；节点含 `class, name, text, tooltip, accessibleName, password, bounds, children`，`JComboBox` 另有 `items[]`、`selectedIndex`、`selectedItem`。节点上限 20000，超限置 `truncated:true`；采集失败输出 `{"error":"..."}`。
- 构建与驱动：`scripts/build-java.sh` 构建；`scripts/probe-login-tree.js --pid <目标JVM> --out <dump.json>` 驱动（复用 AttachHelper attach → 轮询 JSON 落盘 → 打印窗口/组件摘要；AttachHelper 失败时如实回传退出码与原因首行）。
- 集成验证：`tests/swing-agent-integration.test.js` 第 8 项——对模拟登录窗 dump 断言窗口数与组件数、JPasswordField 带 `password:true`、`text` 字段无内容、组合框 3 个数据中心，且原始 JSON 不含密码。
- 真实客户端验证（2026-12-03，B 类授权，目标 1.8.0_181 主界面「金蝶EAS Cloud-圣沣集团EAS8.8」NewMainFrame）：838 组件完整枚举，`truncated:false`；JTextComponent 内容未落盘；探测后目标进程存活、attach listener 仍健康（jstack 复核）。
- JDK 8 目标兼容性（2026-12-03，与真实客户端同构 JDK 的 Swing 演示程序，jstack 实证 EDT 忙窗）：三路径通过——EDT 空闲直接落盘；EDT 忙中排队（queued 标记 → 空闲后迟到落盘）；长忙超时（客户端报 queued 超时后，窗尾两个排队 probe 相继落盘）。据此修补：`AttachHelper.java` 对 JDK 8u 忙窗内/二次注入回包的裸数字码（`"0"`=成功）容错——异常消息为纯数字时警告后继续，最终以输出文件为准，消除 `AgentLoadException: 0` 假阴性；`probe-login-tree.js` 失败判定仅以非 0 退出码为准（exit 0 + stderr 容错警告继续轮询，超时消息附 stderr）。
- 仍未验证：Windows/macOS 实机。
- 运维注意：attach listener 一旦因 load 处理卡死（如旧版 invokeAndWait 挂起）即永久占死，须重启目标客户端进程才能再 attach；同一目标重复 load 前先以带超时的 jstack 确认诊断通道健康；attach 前必须核对目标 cmdline（勿用 `pgrep -x java -o`）。
