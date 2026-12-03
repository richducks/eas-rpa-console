# Windows 全链路实机验证清单

本仓库日常开发在 Linux 上进行，Windows 侧的打包、凭据与客户端自动化只能代码级保证一致性。
本清单给出在一台真实 Windows 机器（或干净虚拟机）上完成需求②验证的最短路径。
每完成一项在 `[ ]` 内打 `x`，发现的问题记录在文末「发现的问题」。

## 0. 准备

- Windows 10/11 x64，未安装过本应用（验证全新安装路径）。
- 准备至少一个真实 EAS 客户端安装目录（含 `bin\` 与 `clientjdk\`）。
- 应用安装包：`npm run build:windows` 产出 `dist/Enterprise-Login-Hub-Setup-<version>-x64.exe`（NSIS，x64）。

## 1. 安装包与品牌（需求② 应用侧）

- [ ] NSIS 安装包能正常安装、卸载，开始菜单快捷方式指向 `Enterprise Login Hub`。
- [ ] 安装后应用可启动；窗口标题/任务栏显示 `Enterprise Login Hub`。
- [ ] 产物文件名为 `Enterprise-Login-Hub-Setup-<version>-x64.exe`（不再出现旧品牌 `EAS-RPA-Workbench-*`）。
- [ ] 安装目录内 `resources\app.asar.unpacked\build\java\` 下存在 attach-helper.jar、datacenter-agent.jar、control-tree-probe.jar（asarUnpack 生效）。

## 2. 凭据链路（DPAPI）

- [ ] 新增账号并保存密码后，`%APPDATA%\eascloud-rpa-console\credentials\` 出现 `<sha256>.bin` 凭据文件。
- [ ] 「查看已保存密码」能读回明文（15 秒后自动切回密文，关闭弹窗立即清空输入框）。
- [ ] 以另一个 Windows 账户登录同一机器，凭据读取应失败或返回空（DPAPI CurrentUser 隔离生效）。
- [ ] 删除账号后凭据文件被清理。

## 3. EAS 客户端自动化（需求② 客户端侧）

对每个目标版本（7.5 / 8.0 / 8.8）重复：

- [ ] 应用「检测客户端」能识别该安装目录（clientjdk 检测通过，无 clientjdk 时给出明确指引）。
- [ ] 配置账号后自动登录成功：数据中心选择、用户名、密码、点击登录四步全部完成。
- [ ] `EAS Java 客户端 ≤8.2 为 JDK 1.6 32 位`：若目标版本自带 clientjdk 为 32 位 1.6，确认 64 位 Node 主进程用该 JDK 启动 agent 不受影响（agent 以 `-javaagent`/attach 方式进入客户端进程，与主进程位数无关）。
- [ ] 登录超时（密码错误）场景返回 `LOGIN_REJECTED`，提示文案正确。

### 验证码场景（需求③）

- [ ] 在开启了验证码的环境（`eascloud` 后台配置）触发登录：应用弹「检测到验证码，请在 EAS 登录窗口手动输入」toast，日志出现 WARN「检测到验证码…」。
- [ ] 手动输完验证码并点登录后，自动化在超时窗口内返回成功，不产生 `LOGIN_VERIFY_TIMEOUT`。
- [ ] 检测到验证码但一直不输入：超时报错文案区分「期间检测到验证码」场景。
- [ ] 未开启验证码的环境回归一遍登录，确认无验证码误报（不弹提示）。

> 注意：验证码识别基于登录窗内「验证码」标签或 `验证码/captcha/verifycode` 命名的输入框（Swing JLabel/JTextField 递归匹配）。
> 若某版本客户端把验证码画在自绘控件里（非 JLabel/命名 JTextField），会退化为普通 `LOGIN_PENDING` 等待——
> 此时应先用 `control-tree-probe` 探测该版本登录窗控件树，把实际特征补充到 `DataCenterAgent.showsCaptchaPrompt`。

## 4. 已知平台限制（不做实机验证即不可声称通过）

- concealLoginWindow / AT-SPI 探测为 Linux 专属分支，Windows 下自动跳过，不影响登录。
- 本清单第 1-3 节全部通过前，不得宣称「Windows 全版本运行顺利」。
