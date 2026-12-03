'use strict';
// 只读组件树探测驱动（S3-02 阶段 B 诊断工具，配合 ControlTreeProbe 使用）。
// 用法：node scripts/probe-login-tree.js --pid <目标JVM PID> --out <输出JSON路径> [--java <java路径>] [--timeout <秒>]
// 行为：经 AttachHelper 把 build/java/control-tree-probe.jar 注入目标 JVM，等待 JSON 落盘后打印摘要。
// 探测是只读的（不点击、不聚焦、不修改组件），文本框内容与密码一律不输出；
// 详见 src/automation/java/ControlTreeProbe.java。
// 真实 EAS 客户端属于 B 类操作，须先取得单独批准（见 重构规划/02-授权与执行协议.md）；
// 模拟 JVM 与集成测试不受此限。

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const helperJar = path.join(root, 'build', 'java', 'attach-helper.jar');
const probeJar = path.join(root, 'build', 'java', 'control-tree-probe.jar');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i + 1 < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) {
      throw new Error(`未知参数：${argv[i]}`);
    }
    args[argv[i].slice(2)] = argv[i + 1];
  }
  return args;
}

function readDump(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.trim()) {
    return null;
  }
  return JSON.parse(raw);
}

function countNodes(window) {
  let count = 0;
  const walk = (node) => {
    count += 1;
    for (const child of node.children || []) {
      walk(child);
    }
  };
  walk(window.root);
  return count;
}

function printSummary(dump, outPath) {
  const lines = [`目标 JVM: ${(dump.jvm && dump.jvm.javaVersion) || '未知'}`,
    `窗口数: ${dump.windows.length}${dump.truncated ? '（输出被截断）' : ''}`];
  for (const window of dump.windows) {
    lines.push(`  [${window.index}] "${window.title}" class=${window.class} 组件=${countNodes(window)}`);
  }
  lines.push(`完整 JSON: ${outPath}`);
  console.log(lines.join('\n'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pid = Number(args.pid);
  const out = args.out;
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error('缺少或非法 --pid');
  }
  if (!out) {
    throw new Error('缺少 --out');
  }

  fs.writeFileSync(out, '');
  const java = args.java || 'java';
  const child = spawn(java, ['-cp', helperJar, 'easrpa.AttachHelper', String(pid), probeJar, out], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const timeoutMs = (Number(args.timeout) || 40) * 1000;
  const deadline = Date.now() + timeoutMs;
  let queuedSeen = false;
  while (Date.now() < deadline) {
    let dump = null;
    try {
      dump = readDump(out);
    } catch {
      dump = null;
    }
    if (dump) {
      if (dump.queued) {
        // agentmain 已落 queued 标记、probe 还在等 EDT：继续轮询等真实结果。
        queuedSeen = true;
        dump = null;
      }
    }
    if (dump) {
      if (dump.error) {
        throw new Error(`探测失败：${dump.error}${stderr.trim() ? `（${stderr.trim()}）` : ''}`);
      }
      printSummary(dump, out);
      return 0;
    }
    // AttachHelper exit 0 时，stderr 可能带「目标回非标准数字码（视为已注入）」的容错
    // 警告（JDK 8u 目标对二次注入/EDT 忙场景回裸数字码），不算失败；只有非 0 退出才终止。
    if (child.exitCode !== null && child.exitCode !== 0) {
      throw new Error(`AttachHelper 退出码 ${child.exitCode}，未产出探测结果${stderr.trim() ? `：${stderr.trim()}` : ''}`);
    }
    // child 退出码 0 属正常路径：agentmain 异步落盘（invokeLater），
    // AttachHelper 先退、JSON 后到，继续等输出文件而不是终止。
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待探测输出超时（${Math.round(timeoutMs / 1000)}s）`
      + (queuedSeen ? '：agent 已注入但目标 EDT 未执行 probe（EDT 可能阻塞或死亡）'
          : '：agent 未见注入标记')
      + (stderr.trim() ? `；${stderr.trim()}` : ''));
}

main().then((code) => process.exit(code)).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
