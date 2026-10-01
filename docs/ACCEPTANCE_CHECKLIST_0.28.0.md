# 0.28.0 发布验收清单

## A. Brooks 工程轮

- [x] Renderer 业务代码通过 `desktop-api.js` 统一访问 preload bridge。
- [x] 运行阶段由独立 `RunTimeline` 状态模型维护。
- [x] runner 事件携带 `attempt / maxAttempts`，协调器仍使用有界重试白名单。
- [x] Linux AT-SPI 只读控件探针通过平台适配器接入，不替换已验证的 Swing Agent 输入后端。
- [x] 诊断收集、脱敏、ZIP 生成位于独立 core 模块。
- [x] 诊断包不包含密码明文，账号/客户端/数据中心内部标识被别名化。
- [x] 原有多客户端、平台适配、runId 进程清理与凭据清理逻辑未被替换。
- [x] 46 项测试无失败：45 通过，1 项 Windows DPAPI 实机测试在 Ubuntu 跳过。
- [x] 实际诊断 ZIP 通过 `unzip -t`。

详见 [`ACCEPTANCE_BROOKS_0.28.0.md`](ACCEPTANCE_BROOKS_0.28.0.md)。

## B. 产品轮

- [x] 诊断页新增“最近一次登录”时间线。
- [x] 失败阶段、错误码与重试次数可见。
- [x] AT-SPI 只读探针映射为“检查登录控件”阶段，不向普通用户暴露内部名称。
- [x] 诊断页提供一个明确的“导出诊断包”入口。
- [x] 页面说明诊断包隐私处理，不要求用户自己找日志文件。
- [x] 正常登录/首次设置路径没有新增步骤。
- [x] 1280×820 与 560×760 的布局截图已在本轮前段生成，证明响应式结构无横向溢出。
- [ ] 中性品牌收口后的打包版最终截图仍需在可用 GPU/桌面会话环境重新抓取；当前自动化运行环境无法完成该 GUI 冒烟。

详见 [`ACCEPTANCE_PRODUCT_0.28.0.md`](ACCEPTANCE_PRODUCT_0.28.0.md)。

## C. 本机可验收产物

```text
dist/Enterprise-Login-Hub-0.28.0-amd64.deb
dist/Enterprise-Login-Hub-0.28.0-x86_64.AppImage
docs/ACCEPTANCE_BROOKS_0.28.0.md
docs/ACCEPTANCE_PRODUCT_0.28.0.md
docs/ACCEPTANCE_CHECKLIST_0.28.0.md
docs/AUTOMATION_ACCEPTANCE_0.28.0.md
docs/screenshots/v0.28.0/diagnostics.png
docs/screenshots/v0.28.0/diagnostics-narrow.png
```

- [x] `npm run build:web` 通过。
- [x] `npm test` / `npm run check` / `npm run acceptance` / `npm run build:web` 在最终代码上通过。
- [x] Linux 宿主检查通过，并用与 `build:linux` 等价的本地 electron-builder 命令完成最终发行包构建。
- [ ] 打包版 GUI 冒烟未完成：二进制能启动到 Electron/Chromium，但当前自动化环境 GPU 子进程不可用并触发超时。
- [x] AppImage SHA-256：`a1decf462241152490e8c186a16202f18f690ff98a72c61797a242989e7ab2d0`。
- [x] Deb SHA-256：`0a197cf9556dd834317c03c10a8c3073128a1459ee38c4069435b3266b4c0896`。
- [x] 包内 `keytar.node` 为 x86-64 ELF，`probe_atspi_controls.py` 已进入 `app.asar.unpacked`。
- [x] 包内 `build/icon.png` SHA-256 为 `8bfee1fdcf1ec0c052cdc47ec5c271950ad3241c6e557e10c7c9346f8b7d93d9`，与新中性登录图标一致；旧 EAS 蝴蝶图标被验收规则显式禁止回流。
- [ ] Windows 安装包：必须在 Windows 主机构建与 EAS 实机验收，本轮不伪造通过状态。
- [ ] macOS 包：必须在 macOS 主机构建、签名、公证并做 EAS 实机验收。

## D. 发布前仍需人工确认

- [ ] 在真实 EAS 客户端上制造一次可控失败，确认时间线与真实失败阶段一致。
- [ ] 打开导出的 ZIP 人工抽查一次，确认客户现场的路径/日志没有超出预期的信息。
- [ ] 只有 EAS 实机 AT-SPI 探针连续确认四类信号完整后，才考虑让 AT-SPI 承担实际输入。
- [ ] Windows 正式包完成 DPAPI、窗口探测、Java Swing Agent 和安装升级回归后再发布 Windows Release。

0.28.0 可以作为本机体验/验收版本；跨平台正式发布仍以目标系统实机证据为准。
