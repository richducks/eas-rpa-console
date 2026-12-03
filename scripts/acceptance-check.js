const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const packageJson = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));

assert.equal(lock.version, packageJson.version, 'package-lock 顶层版本必须与 package.json 一致');
assert.equal(lock.packages[''].version, packageJson.version, 'package-lock 根包版本必须与 package.json 一致');

const jsFiles = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.isFile() && entry.name.endsWith('.js')) jsFiles.push(full);
  }
}
walk(path.join(root, 'src'));
const platformReads = jsFiles.filter(file => fs.readFileSync(file, 'utf8').includes('process.platform')).map(file => path.relative(root, file).split(path.sep).join('/'));
assert.deepEqual(platformReads, ['src/platform/index.js'], 'process.platform 只能出现在平台入口');

const { DEFAULT_CONFIG } = require(path.join(root, 'src/core/config'));
assert.deepEqual(DEFAULT_CONFIG.clients, [], '首次启动不得注入演示客户端');
assert.equal(DEFAULT_CONFIG.active_client_id, null, '首次启动不得伪造当前客户端');
assert.deepEqual(DEFAULT_CONFIG.accounts, [], '首次启动不得注入演示账号');
assert.equal('data_centers' in DEFAULT_CONFIG.ui, false, '数据中心必须属于客户端，而不是全局 UI');
assert.equal('launcher' in DEFAULT_CONFIG, false, '启动配置必须属于客户端，而不是全局配置');
for (const deadField of ['screenshot_on_failure', 'max_instances']) assert.equal(deadField in DEFAULT_CONFIG.global, false, `默认配置不得继续暴露未实现字段：${deadField}`);

const coreSource = fs.readdirSync(path.join(root, 'src/core')).filter(name => name.endsWith('.js')).map(name => read(`src/core/${name}`)).join('\n');
// 工具名允许作为探测结果键/解释文案出现（S1 引入 ports 后 core 只读取 evidence，与 check:boundary R3 一致），
// 禁止的是作为命令或参数被调用（如 spawn('wmctrl', ...)）；精确规则以 npm run check:boundary 为准。
const forbiddenInCore = ['powershell.exe', 'taskkill.exe', '/proc/', /(secret-tool|loginctl|wmctrl|xwininfo|xprop)['"]\s*,/];
for (const forbidden of forbiddenInCore) {
  const present = forbidden instanceof RegExp ? forbidden.test(coreSource) : coreSource.includes(forbidden);
  assert.equal(present, false, `核心层不得包含平台实现：${forbidden instanceof RegExp ? forbidden.source : forbidden}`);
}

const html = read('src/renderer/index.html');
for (const required of ['direct-login-form', 'shell-data-center', 'shell-username', 'shell-password', 'workbench-view', 'workspace-home-page', 'workspace-apps-page', 'workspace-tasks-page', 'diagnostic-drawer', 'settings-drawer', 'eas-update-server', 'eas-server']) assert.ok(html.includes(required), `Electron 工作台缺少：${required}`);
for (const forbidden of ['Keyring 凭据', '自动化能力矩阵', '企业登录中心']) assert.equal(html.includes(forbidden), false, `主界面不应继续暴露旧实现术语：${forbidden}`);
assert.ok(html.includes('<title>EAS RPA 工作台</title>'), '窗口标题必须使用 EAS RPA 工作台');
assert.ok(html.includes('EAS RPA'), '登录页必须使用 RPA 工作台视觉身份');
assert.ok(html.includes('应用中心'), '登录后必须存在 Electron 应用中心');
assert.equal(packageJson.build.productName, 'EAS RPA 工作台', '桌面应用显示名必须使用 EAS RPA 工作台');
assert.ok(packageJson.build.artifactName.startsWith('EAS-RPA-Workbench-'), '发布包文件名必须使用 EAS RPA Workbench 名称');
for (const required of ['manual-datacenter', 'delete-account', 'client-modal', 'client-editor-modal', 'delete-client']) assert.ok(html.includes(required), `失败/维护路径缺少一致的界面入口：${required}`);
// S2-11 起渲染层按职责拆成多个 classic script（共享全局作用域），这里拼接业务层脚本做断言；
// desktop-api/run-state/web-bridge 属于服务边界与状态模型，由下方各自的断言覆盖。
const rendererLayerFiles = fs.readdirSync(path.join(root, 'src/renderer'))
  .filter(name => name.endsWith('.js') && !['desktop-api.js', 'run-state.js', 'web-bridge.js'].includes(name));
const renderer = rendererLayerFiles.map(name => read(`src/renderer/${name}`)).join('\n');
assert.equal(renderer.includes('window.prompt('), false, '主流程不得回退到浏览器原生 prompt');
assert.ok(renderer.includes('await checkCredentials();'), '批量登录前必须预检查凭据，避免任务启动后才发现缺密码');
assert.ok(renderer.includes('client_id: selectedClientId'), '新增账号必须显式绑定当前客户端');
assert.ok(renderer.includes("desktop.startFoundationRun({ clientId: selectedClientId, dataCenter: selectedDataCenter })"), '批量登录必须同时传客户端和数据中心边界');
assert.ok(renderer.includes('linkedAccounts'), '删除客户端必须检查账号引用');
assert.equal(renderer.includes('window.easDesktop'), false, 'renderer 业务代码不得绕过 desktop-api 服务边界直接访问 preload bridge');
assert.ok(read('src/renderer/desktop-api.js').includes('exportDiagnosticBundle'), '桌面 API 服务必须暴露诊断包导出能力');
assert.ok(read('src/renderer/desktop-api.js').includes('getEasSettings'), '内置 EAS 配置必须通过桌面 API 服务边界读取');
assert.ok(read('src/renderer/desktop-api.js').includes('saveEasSettings'), '内置 EAS 配置必须通过桌面 API 服务边界保存');
assert.ok(read('src/core/eas-connection-settings.js').includes("'UPDATE_SERVER'"), '内置配置必须覆盖更新服务器');
assert.ok(read('src/core/eas-connection-settings.js').includes("'EAS_SERVER'"), '内置配置必须覆盖 EAS 服务器');
assert.ok(read('src/core/desktop-integration.js').includes('EASCloudClient.desktop'), 'EASCloudClient 必须由用户级应用菜单入口接管');
assert.ok(read('src/core/desktop-integration.js').includes('EASCloudSetting.desktop'), 'EASCloudSetting 必须由用户级应用菜单入口接管');
assert.ok(read('src/renderer/run-state.js').includes('class RunTimeline'), '运行阶段必须由独立状态模型维护');
assert.ok(html.includes('export-diagnostics'), '诊断页必须提供诊断包导出入口');
assert.ok(html.includes('run-timeline'), '诊断页必须展示运行阶段时间线');

const configSource = read('src/core/config.js');
const registrySource = read('src/core/client-registry.js');
const discoverySource = read('src/core/datacenter-discovery.js');
assert.ok(configSource.includes('migrationBackupPath'), '旧单客户端配置迁移必须保留独立备份');
assert.ok(registrySource.includes('client_id'), '客户端模型必须负责旧账号绑定迁移');
assert.ok(discoverySource.includes("account.client_id === client.id"), '数据中心回退必须隔离客户端账号');

const css = read('src/renderer/styles.css');
assert.equal((css.match(/:root\{/g) || []).length, 1, '视觉变量必须只有一套根定义，避免主题层叠互相覆盖');
assert.ok(css.includes('.auth-view'), '登录界面必须是 Electron RPA 风格独立视图');
assert.ok(css.includes('.workbench-view'), '登录后必须保留 Electron 工作台视图');
assert.ok(css.includes('.workbench-sidebar'), '工作台必须提供统一侧边导航');
assert.ok(css.includes('.side-drawer'), '诊断与配置必须内置为工作台抽屉');
assert.equal(css.includes('min-width:680px'), false, '窗口不得使用固定 680px 最小页面宽度制造横向滚动');
assert.ok(css.includes('@media(max-width:980px)'), '工作台必须具备窄窗口响应式断点');

// 主进程层 = 组合根 src/main.js + src/main/ 下模块（S2-09 拆分后处理器与窗口逻辑不再位于 main.js）。
const mainProcess = ['src/main.js', ...fs.readdirSync(path.join(root, 'src/main')).filter(name => name.endsWith('.js')).sort().map(name => `src/main/${name}`)].map(read).join('\n');
assert.ok(mainProcess.includes('const MIN_WINDOW_WIDTH = 420;'), '桌面窗口必须保留可用的最小宽度');
assert.ok(mainProcess.includes('EAS_RPA_SCREENSHOT_WIDTH'), '响应式布局必须支持固定尺寸截图回归');
assert.ok(mainProcess.includes("handle('client:inspect'"), '客户端路径与版本探测必须由桌面主进程提供明确边界');
assert.ok(mainProcess.includes("'build', 'icons', '512x512.png'"), '桌面窗口必须使用统一应用图标');
assert.equal(packageJson.build.linux.icon, 'build/icons', 'Linux 桌面包必须使用标准尺寸图标目录');
assert.equal(packageJson.build.win.icon, 'build/icon.png', 'Windows 安装包必须使用统一的中性应用图标');
assert.ok(packageJson.build.files.includes('build/icon.png'), '运行时必须保留中性应用图标');
assert.ok(packageJson.build.files.includes('build/icons/512x512.png'), '运行时必须打包标准 512px 窗口图标');
for (const size of [16,32,48,64,128,256,512,1024]) assert.ok(fs.existsSync(path.join(root, `build/icons/${size}x${size}.png`)), `缺少标准桌面图标尺寸：${size}`);
const iconDigest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'build/icon.png'))).digest('hex');
assert.notEqual(iconDigest, '37b475814389782e848af9a3718e28395ab1f47e065967a207c3af3a2d3cd9bf', '0.28.0 不得回退到旧 EAS 蝴蝶图标');

const coordinator = read('src/core/run-coordinator.js');
assert.ok(coordinator.includes('RETRYABLE_CODES'), '重试必须使用显式瞬时错误白名单');
assert.ok(coordinator.includes('maxAttempts: retryCount + 1'), '重试次数必须进入运行事件上下文');
const diagnosticsSource = read('src/core/diagnostics.js');
assert.ok(diagnosticsSource.includes('writeDiagnosticBundle'), '核心层必须提供诊断包导出实现');
assert.ok(diagnosticsSource.includes("'[REDACTED]'"), '诊断导出必须具备显式脱敏规则');
assert.ok(read('src/core/user-data-migration.js').includes('migrateLegacyUserData'), '品牌重命名必须提供旧用户数据自动迁移，不能让升级看起来像配置丢失');
assert.equal(coordinator.includes('NON_RETRYABLE_CODES'), false, '未知错误不得默认重试');
const runnerSource = read('src/core/runner.js');
const linuxSource = read('src/platform/linux.js');
const swingAgentSource = read('src/automation/java/DataCenterAgent.java');
assert.ok(runnerSource.includes('PROBE_LOGIN_CONTROLS'), 'Linux 登录窗口出现后必须记录控件级辅助功能探针结果');
assert.ok(runnerSource.includes('CONCEAL_LOGIN_WINDOW'), '前置登录壳必须尝试隐藏原生 EAS 登录窗口');
assert.ok(linuxSource.includes('probe_atspi_controls.py'), 'Linux 平台层必须提供 AT-SPI 登录控件只读探针');
assert.ok(fs.existsSync(path.join(root, 'src/automation/probe_atspi_controls.py')), '发布源码必须包含 AT-SPI 控件探针');
assert.ok(packageJson.build.asarUnpack.includes('src/automation/*.py'), 'Python 自动化探针必须从 asar 解包后可被系统 Python 执行');
assert.ok(swingAgentSource.includes('findUsernameField'), 'Swing Agent 必须按语义选择用户名控件，不能只依赖最后一个文本框');
assert.ok(swingAgentSource.includes('getLabelFor()'), 'Swing Agent 应优先使用 JLabel 与输入框的显式关联');

const manager = read('src/core/process-manager.js');
assert.ok(manager.includes('stopRun(runId)'), '失败恢复必须支持按 runId 回收全部进程');

console.log(`acceptance: PASS v${packageJson.version}`);
console.log('architecture: host-OS boundary PASS');
console.log('failure recovery: bounded retry + run cleanup PASS');
console.log('product shell: Electron login + persistent workbench PASS');
console.log('visual system: RPA desktop workspace PASS');
