#!/usr/bin/env node
'use strict';
// S1-02 Domain/Application 边界检查：核心业务层（src/core）不得直接触达平台能力。
// 规则与理由见 docs/s1-platform-ports.md 第 2 节。
// 扫描范围不含 src/renderer、src/preload.js、src/main.js、src/main/：renderer 是桌面 UI 层（Electron API 是其本职），
// main 是组合根（负责选择适配器，允许 process.platform）。
const fs = require('fs');
const path = require('path');

const CORE_DIR = path.join(__dirname, '..', 'src', 'core');

const RULES = [
  { id: 'R1-process-platform', pattern: /process\.platform/, reason: '平台判断只允许出现在 src/platform 适配器与 src/main.js、src/main/ 组合层' },
  { id: 'R2-child-process', pattern: /require\(\s*['"]child_process['"]\s*\)/, reason: '进程操作必须通过 process-lifecycle 端口（spawnProcess/runTool/stopProcess）' },
  { id: 'R3-credential-api', pattern: /\b(?:ProtectedData|SecItemCopyMatching|System\.Security)\b|require\(\s*['"]keytar['"]\s*\)|from\s+['"]keytar['"]|keytar\.(?:get|set|delete)Password|['"]secret-tool['"]\s*,\s*\[|\(\s*['"]secret-tool['"]\s*[,)]/, reason: '凭据 API 调用只允许在 src/platform 适配器中实现；keytar/Keyring/DPAPI 作为后端标识或解释文案、password_keyring_* 字段名与 tools 证据键访问不受限' },
  { id: 'R4-system-path', pattern: /(?<![A-Za-z])[A-Za-z]:\\(?![/])|\/opt\/|\/usr\/|\/Applications\//, reason: '平台默认路径只在适配器中定义' },
  { id: 'R5-electron', pattern: /require\(\s*['"]electron['"]\s*\)/, reason: '核心业务不得依赖桌面 API' }
];

function listJsFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJsFiles(full));
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

const violations = [];
for (const file of listJsFiles(CORE_DIR)) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const rule of RULES) {
      if (rule.pattern.test(line)) {
        violations.push({ file: path.relative(path.join(__dirname, '..'), file), line: index + 1, rule: rule.id, reason: rule.reason, text: line.trim() });
      }
    }
  });
}

if (violations.length) {
  console.error(`边界检查失败：src/core 存在 ${violations.length} 处违规`);
  for (const violation of violations) {
    console.error(`  [${violation.rule}] ${violation.file}:${violation.line} — ${violation.reason}\n    ${violation.text}`);
  }
  process.exit(1);
}
console.log(`边界检查通过：src/core ${listJsFiles(CORE_DIR).length} 个文件未直接触达平台能力（R1-R5）`);
