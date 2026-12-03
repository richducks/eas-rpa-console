# S2-11 渲染层模块拆分

## 目标与结论

`src/renderer/app.js` 曾同时承载状态、DOM 工具、登录页视图、客户端/账号/数据中心维护、登录执行、诊断与导航（886 行）。S2-11 在不改变任何外部行为的前提下按职责拆分，`app.js` 只剩事件绑定与 `boot()` 启动编排（<100 行）。

行为固化先于拆分：`tests/renderer-app.test.js` + `tests/renderer-harness.js`（Node `vm` 中的 DOM/bridge 夹具）共 28 项行为测试先在未拆分的 `app.js` 上全部通过，拆分后原样重跑仍全部通过。测试只断言可观察行为——bridge 调用、DOM 输出、toast、localStorage——不依赖内部函数归属。

## 模块与加载顺序

渲染层是**无打包的 classic script**：所有业务脚本共享同一个全局作用域，`index.html` 的 `<script>` 顺序就是依赖顺序。拆分只移动顶层声明，不引入 IIFE/模块包装，因此函数名、`window.showWorkspacePage` 等既有导出与内联事件行为完全不变。

| 顺序 | 文件 | 职责 |
|---|---|---|
| 1 | `web-bridge.js` | 浏览器预览版 bridge（桌面能力在网页端的安全降级） |
| 2 | `desktop-api.js` | `window.easApp.desktop`：preload bridge 的唯一收口 |
| 3 | `run-state.js` | 运行阶段状态模型 `RunTimeline` 与阶段文案 |
| 4 | `state.js` | 应用状态（配置/客户端/账号/数据中心/运行态）与只读选择器 |
| 5 | `dom.js` | `$`/`$$`/`escapeHtml`/`now`/`uniqueStrings`、toast、日志、运行时间线 |
| 6 | `workbench.js` | 登录后工作台：应用中心模块、页签切换、进入/演示工作台 |
| 7 | `login-view.js` | 登录页视图：客户端切换器、登录外壳、就绪检查、数据中心与账号列表 |
| 8 | `config-store.js` | 配置读写与凭据预检查 |
| 9 | `clients.js` | 客户端管理（列表/编辑/目录探测/激活/删除）与客户端表单 |
| 10 | `datacenters.js` | 数据中心读取、手动新增与弹窗 |
| 11 | `accounts.js` | 账号弹窗（新增/编辑/删除）与账号表单（含凭据存取） |
| 12 | `login-run.js` | 单账号/直登/批量登录、停止、任务事件处理 |
| 13 | `diagnostics.js` | 环境诊断、诊断包导出、内置 EAS 连接配置读写 |
| 14 | `navigation.js` | 抽屉开合与页面导航 |
| 15 | `app.js` | 事件绑定与 `boot()` |

各文件只做声明，**不在加载期调用其他模块**（事件绑定与启动集中在 `app.js`），因此除上表顺序外不存在加载期耦合。

## ESLint 约定

共享全局作用域下，跨文件引用必须显式声明，以保留 `no-undef`/`no-unused-vars` 的防护：

- 使用方文件顶部写 `/* global foo, bar:writable */`（被本文件重新赋值的状态变量标 `:writable`）；
- 声明方文件顶部写 `/* exported foo */`，表示该顶层声明由其他脚本使用。

## 长期守卫

- `tests/renderer-structure.test.js`：加载顺序、逐文件语法解析、全局函数/状态声明不重复、`app.js` 只剩 `boot`、状态集中在 `state.js`、业务脚本不得访问 `window.easDesktop`。
- `tests/renderer-app.test.js`：28 项行为回归，拆分/合并/调整内部实现时必须先跑通。
- `scripts/acceptance-check.js`：渲染层断言改为拼接业务层脚本（`desktop-api`/`run-state`/`web-bridge` 由各自断言覆盖）。
- `scripts/build-web.js`：网页预览版复制 `src/renderer` 下全部 html/css/js，新增脚本无需改构建脚本。
