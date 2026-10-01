# 0.28.0 自动化可靠性验收

## 范围

这一版不把未经 EAS 实机验证的新输入后端直接接管生产登录。Linux 仍使用已验证的 Java Swing Agent 提交登录，但在登录窗口出现后增加只读 AT-SPI 控件探针，为后续真正的 AT-SPI 语义自动化建立可量化前提。

## 已完成

- [x] Linux 平台可按目标 Java PID 和登录窗口标题运行 AT-SPI 控件探针。
- [x] 探针只统计和判断控件能力，不读取输入框文本，不写入用户名或密码。
- [x] 探针检查数据中心 ComboBox、可编辑用户名 Text、Password 与 Login Button 四类信号。
- [x] AT-SPI 不完整时不阻断登录，状态事件明确记录并继续使用 Java Swing Agent。
- [x] 打包场景自动把 `app.asar` 路径转换到 `app.asar.unpacked`，Python 文件可被系统解释器直接执行。
- [x] Swing Agent 不再把“最后一个可编辑 JTextField”无条件当用户名框；优先使用 `JLabel.getLabelFor()`、组件名、ToolTip 与 AccessibleName。
- [x] 登录按钮优先精确匹配“登录”，再使用包含匹配，降低误点同类按钮风险。
- [x] `datacenter-agent.jar` 重新以 Java 8 classfile（major version 52）构建，保持旧 EAS JDK 兼容边界。

## 自动化验证

执行：

```bash
python3 -m py_compile src/automation/probe_atspi_controls.py
npm test
npm run check
npm run acceptance
```

验收重点：

1. Node 单元测试全部通过；Windows 专属 DPAPI 测试在 Linux 允许跳过。
2. `scripts/acceptance-check.js` 必须验证 AT-SPI 探针、asar 解包配置和 Swing Agent 语义选择代码存在。
3. Linux 构建产物必须同时包含 `src/automation/probe_atspi_controls.py` 与更新后的 `build/java/datacenter-agent.jar`。

## 当前机器实机结果

在当前 Ubuntu 桌面上对两条正在运行的 EAS Java 进程执行只读探针，均返回 `ACCESSIBILITY_APP_NOT_FOUND`。这说明系统 AT-SPI 运行库本身可用，但当前 EAS JVM 尚未通过 Java Accessibility Bridge / ATK Wrapper 暴露 Swing 应用树。因此 0.28.0 保留 Swing Agent 为生产登录后端是必要的；不能仅凭“系统安装了 AT-SPI”就宣称控件级自动化可用。

## 下一阶段条件

只有在 EAS 实机探针连续确认四类信号都为 `true` 后，才把 AT-SPI 从“只读探针”升级为实际输入后端。届时仍保留 Swing Agent 作为回退，避免 Wayland、Java Accessibility Bridge 或 EAS 自定义 Swing 控件差异导致登录链路退化。
