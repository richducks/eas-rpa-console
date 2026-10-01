const fs = require('fs');
const os = require('os');
const path = require('path');

function quoteExec(value) {
  return `"${String(value).replace(/[\\"`$]/g, '\\$&')}"`;
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  fs.writeFileSync(temporary, content, { mode: 0o755 });
  fs.renameSync(temporary, filePath);
}

function launcherContent({ name, comment, executable, mode, icon }) {
  return `[Desktop Entry]\nType=Application\nVersion=1.0\nName=${name}\nComment=${comment}\nExec=${quoteExec(executable)} --mode=${mode}\nIcon=${icon}\nTerminal=false\nCategories=Office;Finance;\nStartupNotify=true\n`;
}

function syncDesktopIntegration(options = {}) {
  const homeDirectory = options.homeDirectory || os.homedir();
  const executable = options.executable;
  if (!executable) throw new Error('desktop integration requires executable');
  const applications = path.join(homeDirectory, '.local', 'share', 'applications');
  const clientIcon = options.clientIcon && fs.existsSync(options.clientIcon) ? options.clientIcon : options.fallbackIcon;
  const settingIcon = options.settingIcon && fs.existsSync(options.settingIcon) ? options.settingIcon : clientIcon;
  const clientDesktop = path.join(applications, 'EASCloudClient.desktop');
  const settingDesktop = path.join(applications, 'EASCloudSetting.desktop');
  atomicWrite(clientDesktop, launcherContent({ name: '金蝶 EAS Cloud', comment: 'EAS Cloud 登录', executable, mode: 'login', icon: clientIcon }));
  atomicWrite(settingDesktop, launcherContent({ name: '金蝶 EAS Cloud 配置', comment: 'EAS Cloud 客户端连接与运行配置', executable, mode: 'settings', icon: settingIcon }));

  const hiddenPackageEntry = path.join(applications, 'enterprise-login-hub.desktop');
  atomicWrite(hiddenPackageEntry, `[Desktop Entry]\nType=Application\nName=EAS Cloud Login Shell\nExec=${quoteExec(executable)} --mode=login\nNoDisplay=true\nTerminal=false\n`);

  for (const file of ['EASCloudClient.desktop', 'EASCloudSetting.desktop']) {
    const desktopCopy = path.join(homeDirectory, 'Desktop', file);
    try { if (fs.existsSync(desktopCopy)) fs.rmSync(desktopCopy); } catch { /* desktop cleanup is best effort */ }
  }
  return { clientDesktop, settingDesktop, hiddenPackageEntry };
}

module.exports = { quoteExec, launcherContent, syncDesktopIntegration };
