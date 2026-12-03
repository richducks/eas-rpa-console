'use strict';
// S2-02 凭据传输：Node → Java AttachHelper → 目标 JVM 内 Agent 的控制指令通道。
//
// v1 协议把控制指令（含 Base64 密码）明文写入系统临时目录，由 Agent 在目标 JVM 内自行读文件；
// 进程崩溃或临时目录被快照/清理时密码会残留。v2 协议改为：
//   1. Node 为每条指令生成一次性 AES-256-GCM 密钥，指令加密后落盘（文件只含 [12 字节 IV][密文+16 字节 GCM 标签]）；
//   2. 密钥通过子进程环境变量 EAS_CONTROL_KEY 交给 AttachHelper（不进命令行、不写文件、不打日志）；
//   3. AttachHelper 解密后立即删除密文文件，明文仅作为 attach 参数传入目标 JVM，由 Agent 在内存中解析。
// 无密钥时 AttachHelper/Agent 退回 v1 文件模式，供数据中心发现等不含凭据的调用继续使用。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ENVIRONMENT_VARIABLE = 'EAS_CONTROL_KEY';
// 与 DataCenterAgent.agentmain 约定的内联载荷前缀；文件系统路径不会以该前缀开头。
const INLINE_PAYLOAD_PREFIX = 'v2:';

function generateKey() {
  return crypto.randomBytes(KEY_BYTES);
}

function encryptControl(key, payload) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(payload, 'utf8'), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, encrypted, cipher.getAuthTag()]);
}

function decryptControl(key, blob) {
  if (blob.length < IV_BYTES + TAG_BYTES) throw new Error('控制指令密文长度不足');
  const iv = blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(blob.length - TAG_BYTES);
  const encrypted = blob.subarray(IV_BYTES, blob.length - TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

// 控制指令的统一封装：无论是否含凭据都走加密通道，避免两条代码路径在安全属性上出现差异。
// 返回 { controlPath, environment }：controlPath 指向密文文件，environment 为传给 AttachHelper 的环境变量增量。
function sealControl(directory, lines) {
  const key = generateKey();
  const keyHex = key.toString('hex');
  const controlPath = path.join(directory, `control-${crypto.randomBytes(8).toString('hex')}.bin`);
  fs.writeFileSync(controlPath, encryptControl(key, lines.join('\n')), { mode: 0o600 });
  return { controlPath, environment: { [KEY_ENVIRONMENT_VARIABLE]: keyHex } };
}

module.exports = {
  KEY_BYTES,
  IV_BYTES,
  TAG_BYTES,
  // 协议版本（S2-13）：当前 v2。升级时必须同时更新 Java 侧前缀常量、重建两个 jar、更新 docs/automation-protocol.md 与 tests/agent-protocol.test.js。
  PROTOCOL_VERSION: 2,
  KEY_ENVIRONMENT_VARIABLE,
  INLINE_PAYLOAD_PREFIX,
  generateKey,
  encryptControl,
  decryptControl,
  sealControl
};
