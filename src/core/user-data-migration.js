const fs = require('fs');
const path = require('path');

const MIGRATABLE_FILES = ['config.yaml', 'config.yaml.bak', 'config.yaml.pre-multi-client.bak', 'window-state.json'];

function migrateLegacyUserData({ currentDirectory, legacyDirectories = [] }) {
  const current = path.resolve(currentDirectory);
  const currentConfig = path.join(current, 'config.yaml');
  if (fs.existsSync(currentConfig)) return { migrated: false, reason: 'current-config-present', files: [] };

  const source = legacyDirectories
    .map(directory => path.resolve(directory))
    .find(directory => directory !== current && fs.existsSync(path.join(directory, 'config.yaml')));
  if (!source) return { migrated: false, reason: 'legacy-config-not-found', files: [] };

  fs.mkdirSync(current, { recursive: true, mode: 0o700 });
  const files = [];
  for (const filename of MIGRATABLE_FILES) {
    const from = path.join(source, filename);
    const to = path.join(current, filename);
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    fs.copyFileSync(from, to);
    try { fs.chmodSync(to, 0o600); } catch { /* best effort on filesystems without POSIX modes */ }
    files.push(filename);
  }
  return { migrated: files.includes('config.yaml'), reason: files.includes('config.yaml') ? 'legacy-config-migrated' : 'legacy-config-not-found', files };
}

module.exports = { MIGRATABLE_FILES, migrateLegacyUserData };
