# IPC 契约（主进程 ⇄ 渲染进程）

状态：S2-01/S2-10 已落地。渲染进程只能通过 `window.easDesktop`（`src/preload.js`，contextBridge）调用主进程；主进程所有 `ipcMain.handle` 必须经 `src/core/ipc/register.js` 注册，禁止直接调用 `ipcMain.handle`。

## 1. 调用链

```
renderer ──invoke(channel, …args)──▶ preload(白名单桥) ──▶ register.handle
                                                              ├─ sender-policy  → IPC_UNTRUSTED_SENDER
                                                              ├─ contract       → IPC_INVALID_ARGS / IPC_UNKNOWN_CHANNEL
                                                              └─ 业务 handler(event, …规范化参数)
```

- **sender-policy**：sender 必须是 `createWindow` 登记的 webContents，请求来自其主框架，且框架 URL 等于入口页 `index.html`（允许 `#` 片段）。
- **contract**：每个通道声明 `effect`（效果级别）与参数校验；校验只看结构/长度，业务判断留在 handler。
- **拒绝上报**：`logger.write('WARN', 'IPC_REJECTED', { channel, error_code, reason })`，只含通道名与原因，**不含参数**（参数可能含密码）。
- **渲染页加固**（`hardening.js`）：`sandbox: true`、拒绝所有新窗口、阻止离开入口页的导航/重定向、禁止 `<webview>`。
- 渲染层收到的拒绝是 Promise rejection，消息形如 `Error invoking remote method 'credentials:store': IpcError: IPC_INVALID_ARGS: …`。

## 2. 通道清单

| 通道 | effect | 参数 | 返回 |
|---|---|---|---|
| `environment:get` | read | — | `{platform, session, display, architecture, hostname}` |
| `environment:probe` | read | `clientId?` | 环境探测结果 |
| `config:get` | read | — | `{config, path, recovery}` |
| `config:save` | write-config | `config` 普通对象 ≤ 256 KB | `{valid, errors?, path}` |
| `credentials:check` | read | `accountId` | `{available, code?}` |
| `credentials:store` | credential-store | `{accountId, password}`（password 非空 ≤ 1024） | `{stored, code?}` |
| `credentials:delete` | credential-store | `accountId` | `{deleted, code?}` |
| `app:paths` | read | — | `{userData, config, logs}` |
| `app:launch-mode` | read | — | `string` |
| `app:hide-window` | window | — | `{hidden}` |
| `diagnostics:preview` | read | `clientId?` | 诊断快照 |
| `diagnostics:export` | dialog | `clientId?` | `{exported, filePath?, …}` |
| `task:start-foundation` | process-control | `dataCenter` 字符串 或 `{clientId?, dataCenter?}` | 运行汇总 |
| `task:start-account` | process-control | `accountId` | 运行汇总 |
| `task:stop` | process-control | — | `runner.stop()` 结果 |
| `datacenters:discover` | process-control | `clientId?` | `{ok, dataCenters, windowBackend}` |
| `client:inspect` | read | `directory` 绝对路径 | 目录检查结果 |
| `eas-settings:get` | read | `clientId` | `{ok, …}` |
| `eas-settings:save` | write-client-config | `{clientId, values}` | `{ok, changed}` |
| `client:open-settings` | launch-external | `clientId` | `{launched, source}` |
| `launcher:pick` | dialog | — | 路径或 `null` |
| `client-directory:pick` | dialog | — | 路径或 `null` |

事件通道 `task:event`（主进程 → 渲染进程，经 `onTaskEvent` 订阅）承载运行进度，payload 由 `runner.js` 产生。

## 3. 错误码（IPC 层）

| 错误码 | 触发条件 | 是否记录日志 |
|---|---|---|
| `IPC_UNTRUSTED_SENDER` | 未登记 sender / 非主框架 / URL 不是入口页 | 是 |
| `IPC_INVALID_ARGS` | 参数结构、类型或长度不符合契约 | 是 |
| `IPC_UNKNOWN_CHANNEL` | 通道不在契约表（注册时即抛出） | — |

业务错误仍按各模块既有返回结构（如 `{ok:false, code}`、`{status:'FAILED'}`）返回，IPC 层不包装。统一的全局状态码/错误码模型见 S2-12。

## 4. 取消传播

`task:stop` → `runner.stop()` 置位取消标志并回收本任务启动的进程；`task:start-*` 的 Promise 在运行结束（含 STOPPED）后 resolve 为汇总结果。渲染层不应在取消时丢弃 start 的 Promise，而应依据返回的 `status: 'STOPPED'` 更新界面。

## 5. 新增通道的步骤

1. 在 `contract.js` 的 `CHANNELS` 增加条目（effect + validate）；
2. 在 `src/main/ipc-handlers.js` 用 `handle('<channel>', handler)` 注册（S2-09 起主进程按窗口/启动/IPC/依赖组装/生命周期拆在 `src/main/`，`main.js` 只做组合；新增通道时 `tests/main-structure.test.js` 会校验契约与注册一一对应）；
3. 在 `preload.js` 暴露具名方法（不要暴露通用的 `invoke`）；
4. 在 `tests/ipc-contract.test.js` 的通道清单中断言存在，并补充参数用例；
5. 更新本文第 2 节。

## 6. 验证记录（2026-12-03，Linux + Electron 38.8.6 + Xvfb）

- 单元：契约 10 项、来源策略/注册器 6 项、加固 3 项通过。
- 真实 Electron harness（加载 `src/main.js`，在渲染页执行探针）：可信调用 4 项放行；6 种非法参数在触达 handler 前被拒；子框架拿不到 `easDesktop`（preload 仅在主框架运行）；`window.open` 返回 `null`、外站导航被阻止、窗口数保持 1；日志记录 6 条 `IPC_REJECTED`，不含任何参数值。
  - 更正（2026-12-03，S2-09 复核 harness）：同源子框架内 `easDesktop` 可见且调用放行（bridge 代理在主框架隔离世界执行，`senderFrame` 归为主框架），上条“子框架拿不到 bridge”不成立；来源策略的主框架拦截仍由单元测试覆盖。渲染层不创建子框架且 CSP `default-src 'self'` 禁止外站框架，残余风险低；建议 S3 为入口页追加 `frame-ancestors 'none'; child-src 'none'`。
- 本机限制：开发版 Electron 的 `chrome-sandbox` 未配置 setuid，且用户命名空间沙箱不可用，harness 以 `--no-sandbox` 运行（仅测试环境）；打包版由 electron-builder 安装 setuid helper，未验证。
- 未验证：Windows/macOS 实机。
