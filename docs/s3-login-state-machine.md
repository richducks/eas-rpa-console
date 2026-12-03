# S3-01 登录状态机

`src/core/login-state-machine.js` 是单账号自动登录流水线的**阶段、分组、合法迁移、截止时间与取消语义**的唯一定义处。`FoundationRunner`（`src/core/runner.js`）只执行每个阶段的具体动作；"下一步能去哪、终态一旦确定不可再变、何时算超时"由状态机裁决。

## 阶段与分组（对应路线图 S3-01 的环节）

| 顺序 | 阶段 | 分组 | 环节 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | `VALIDATE_CONFIG` | prepare | 环境检查 | 启用账号、客户端登记、配置与路径校验 |
| 2 | `VALIDATE_CREDENTIAL` | prepare | 环境检查 | Keyring 凭据存在性 |
| 3 | `DISCOVER_ENV` | prepare | 环境检查 | 会话类型 / 工具探针 |
| 4 | `RESOLVE_CLIENT` | prepare | 客户端解析 | 把客户端目录换算成本平台启动规格（不触碰进程） |
| 5 | `START_CLIENT` | launch | 启动 | 拉起客户端进程，事件携带脱敏后的 `launch` |
| 6 | `WAIT_PROCESS` | launch | 进程等待 | 启动器存活 + EAS Java 子进程出现 |
| 7 | `WAIT_LOGIN_WINDOW` | launch | 窗口等待 | 轮询目标 PID 的登录窗口 |
| 8 | `CONCEAL_LOGIN_WINDOW`（可选，即时） | recognize | 控件识别 | 平台支持时隐藏原生窗口，只发一条 COMPLETE |
| 9 | `PROBE_LOGIN_CONTROLS`（可选，即时） | recognize | 控件识别 | AT-SPI 只读探针，只发一条 COMPLETE |
| 10–12 | `SELECT_DATACENTER` / `SET_USERNAME` / `SET_PASSWORD` | fill | 填表 | 由 Swing Agent 一次完成，状态机逐段登记 |
| 13 | `SUBMIT_LOGIN` | submit | 提交 | 同上 |
| 14 | `VERIFY_LOGIN` | verify | 验证 | 登录结果校验 |
| 终态 | `SUCCESS` / `FAILED` / `STOPPED` | terminal | 终态 | 由 `succeed()` / `fail()` / `stop()` 产生 |

阶段名仍以 `src/core/status-model.js` 为唯一登记处（`RESOLVE_CLIENT` 为本批次新增，kind=`run`）。

## 迁移规则（`NEXT`）

- 主路径严格顺序：`VALIDATE_CONFIG → VALIDATE_CREDENTIAL → DISCOVER_ENV → RESOLVE_CLIENT → START_CLIENT → WAIT_PROCESS → WAIT_LOGIN_WINDOW`。
- 登录窗口出现后按能力分流：`WAIT_LOGIN_WINDOW → CONCEAL_LOGIN_WINDOW | PROBE_LOGIN_CONTROLS | SELECT_DATACENTER`；`CONCEAL_LOGIN_WINDOW → PROBE_LOGIN_CONTROLS | SELECT_DATACENTER`；`PROBE_LOGIN_CONTROLS → SELECT_DATACENTER`。
- 填表到验证：`SELECT_DATACENTER → SET_USERNAME → SET_PASSWORD → SUBMIT_LOGIN → VERIFY_LOGIN`。
- `SUCCESS` 只能来自 `VERIFY_LOGIN`；`FAILED` / `STOPPED` 可来自任意非终态阶段。
- 任何非法迁移（跳阶段、乱序、终态后再进入、成功来自非验证阶段）抛出 `INVALID_STATE_TRANSITION`（登记为 `internal`，不可重试），`details` 带 `from` / `to`。

## 事件与时间线

- `enter(stage, extra, config)`：发送 `RUNNING` 事件（含 `phase`、`deadlineAt`、`attempt` / `maxAttempts` 与动作附带的字段），上一条 RUNNING 记录收束为 COMPLETE。**不单独发 COMPLETE 事件**——与既有事件流一致，渲染层时间线按下一次进入推断完成。
- `record(stage, extra)`：即时阶段，只发一条 `COMPLETE` 事件，时间线记录零时长。
- 终态事件携带 `stageTimeline`：每个阶段的 `{ stage, phase, status, startedAt, endedAt, durationMs, deadlineAt }`，供 S3-09 可观测性与诊断导出使用。
- `config` 只用于计算截止时间，不进入事件负载；测试断言事件中不得出现凭据或配置。

## 截止时间（`STAGE_BUDGETS`）

| 阶段 | 预算 |
| --- | --- |
| `WAIT_PROCESS` | 18 s（启动器存活 3 s + Java 子进程 15 s，与 runner 常量一致） |
| `WAIT_LOGIN_WINDOW` | `global.startup_timeout_seconds` |
| 填表四步 | `global.startup_timeout_seconds`，共用起点 `FORM_FILL`（进入 `SELECT_DATACENTER` 的时刻） |
| `VERIFY_LOGIN` | `global.login_timeout_seconds` |
| 其余 | 无（动作自身即时返回） |

`remainingMs()` 给出当前阶段剩余毫秒；本批次只登记与暴露预算，**统一实施超时与取消由 S3-05 完成**（当前超时仍由 `waitForLoginWindow` / `automateLogin` 内部执行）。

## 取消

- 控制器 `stop()` 置位后，下一次 `enter` / `record` 先于迁移校验抛出 `TASK_CANCELLED`（已停止的运行应报告 STOPPED，而不是把"停止后不再进入下一阶段"误判为程序缺陷），runner 捕获后经 `stop()` 收束为 `STOPPED`。
- 终态确定后 `enter` / `record` / `succeed` / `fail` / `stop` 一律抛 `INVALID_STATE_TRANSITION`。

## 测试

- `tests/login-state-machine.test.js`（9 项）：阶段定义与 status-model 一一对应、主路径事件与时间线、可选阶段分流、即时阶段、非法迁移、终态不可逆、取消优先、截止时间与共用起点、runner 由状态机驱动且不绕过终态。
- `tests/runner.test.js`：事件序列加入 `RESOLVE_CLIENT`；断言终态 `stageTimeline` 全为 COMPLETE、含分组与时长；事件负载不含凭据。

## 与 S2 的关系

S2-12 把阶段 / 错误码收敛到 status-model；本批次在其上定义迁移关系。渲染层（`src/renderer/run-state.js`）仅为 `RESOLVE_CLIENT` 新增标签"解析客户端 / 准备"，其余不变。
