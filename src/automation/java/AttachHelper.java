package easrpa;

import com.sun.tools.attach.AgentLoadException;
import com.sun.tools.attach.VirtualMachine;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 启动独立 JVM，把控制指令经 attach API 交给目标 JVM 内的 DataCenterAgent。
 *
 * 协议 v2（环境变量 EAS_CONTROL_KEY 存在时启用）：args[2] 指向 AES-256-GCM 密文文件
 * [12 字节 IV][密文 + 16 字节 GCM 标签]，本类解密后立即删除密文文件，明文只作为
 * loadAgent 的参数字符串进入目标 JVM——不落盘、不进命令行、不进日志。
 * 协议 v1（无环境变量）：args[2] 为明文控制文件路径，原样透传给 Agent（兼容无凭据调用）。
 */
public final class AttachHelper {
    static final String KEY_ENV = "EAS_CONTROL_KEY";
    static final String INLINE_PAYLOAD_PREFIX = "v2:";
    private static final int KEY_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;

    public static void main(String[] args) throws Exception {
        if (args.length < 3) throw new IllegalArgumentException("用法: AttachHelper <pid> <agentJar> <controlFile>");
        String agentArgs = args[2];
        if (System.getenv(KEY_ENV) != null) {
            agentArgs = INLINE_PAYLOAD_PREFIX + decrypt(Files.readAllBytes(Paths.get(args[2])), System.getenv(KEY_ENV));
            try { Files.deleteIfExists(Paths.get(args[2])); } catch (Exception ignored) { }
        }
        VirtualMachine vm = VirtualMachine.attach(args[0]);
        try {
            try {
                vm.loadAgent(args[1], agentArgs);
            } catch (AgentLoadException e) {
                // JDK 8u 目标在 EDT 忙、agentmain 二次注入时可能回裸数字码（如 "0"=成功）而非
                // "return code: N"；此时 agentmain 实际已执行（queued 标记/输出文件可证），
                // 按假阴性处理：警告后继续，最终结果以 agent 输出文件为准。
                if (isNumeric(e.getMessage())) {
                    System.err.println("[AttachHelper] 目标回非标准数字码 " + e.getMessage()
                            + "（视为已注入）；结果以 agent 输出文件为准");
                } else {
                    throw e;
                }
            }
        }
        finally { vm.detach(); }
    }

    /** 裸数字响应码（如 "0"）表示目标 JVM 按成功路径回码；负数或其他文本照常抛出。 */
    private static boolean isNumeric(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < '0' || c > '9') return false;
        }
        return true;
    }

    static String decrypt(byte[] blob, String keyHex) throws Exception {
        if (keyHex.length() != KEY_BYTES * 2) throw new IllegalArgumentException("控制密钥长度无效");
        if (blob.length < IV_BYTES + TAG_BYTES) throw new IllegalArgumentException("控制指令密文长度不足");
        SecretKeySpec key = new SecretKeySpec(hexToBytes(keyHex), "AES");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BYTES * 8, blob, 0, IV_BYTES));
        return new String(cipher.doFinal(blob, IV_BYTES, blob.length - IV_BYTES), StandardCharsets.UTF_8);
    }

    private static byte[] hexToBytes(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        return out;
    }
}
