package easrpa;

import com.sun.tools.attach.VirtualMachine;

// S1-06 原型：Attach 驱动（对应真实工程中 easrpa.AttachHelper 的角色）。
// JDK 9+ 后 com.sun.tools.attach 位于 jdk.attach 模块，不再需要 tools.jar——与旧 JDK 1.8 目标的差异记录在原型报告中。
public class AttachDriver {
    public static void main(String[] args) throws Exception {
        if (args.length < 3) {
            System.err.println("usage: AttachDriver <pid> <agentJar> <agentArgs>");
            System.exit(64);
        }
        VirtualMachine vm = VirtualMachine.attach(args[0]);
        try {
            vm.loadAgent(args[1], args[2]);
        } finally {
            vm.detach();
        }
        System.out.println("ATTACHED_AND_LOADED pid=" + args[0]);
    }
}
