#!/usr/bin/env sh
# 重建仓库内全部 Java jar（datacenter-agent / attach-helper / control-tree-probe）。
# 以前 jar 靠手工命令构建、无脚本沉淀，此处固化为可重复入口。
# 目标字节码 Java 8（major 52），兼容真实 EAS 客户端自带 JVM；构建机 JDK 9+ 均可。
# AttachHelper 依赖 jdk.attach（com.sun.tools.attach），--release 8 符号表不含该包，
# 故用 -source/-target 8 按当前 JDK 平台类编译（与既有手工构建方式一致）。
# 生产 Agent（datacenter-agent）与只读探测（control-tree-probe）分目录编译，
# 保证探测类不会被打进生产载荷。
set -e
cd "$(dirname "$0")/.."

# 生产侧：AttachHelper + DataCenterAgent（探测源码除外）
javac -source 8 -target 8 -encoding UTF-8 -Xlint:-options -d build/java/classes \
    src/automation/java/AttachHelper.java src/automation/java/DataCenterAgent.java

# 探测侧：ControlTreeProbe 单独目录，避免混入生产 jar
mkdir -p build/java/classes-probe
javac -source 8 -target 8 -encoding UTF-8 -Xlint:-options -d build/java/classes-probe \
    src/automation/java/ControlTreeProbe.java

jar cfm build/java/datacenter-agent.jar src/automation/java/agent-manifest.mf -C build/java/classes easrpa
jar cf build/java/attach-helper.jar -C build/java/classes easrpa/AttachHelper.class
jar cfm build/java/control-tree-probe.jar src/automation/java/probe-manifest.mf -C build/java/classes-probe easrpa
