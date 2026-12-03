#!/usr/bin/env bash
# S1-06 Java Agent 可行性原型（本机模拟，非真实 EAS）：
#   1) 以 --release 8 编译模拟 EAS 登录窗口与 Agent（对齐真实 EAS JDK 1.8 字节码基线）
#   2) Xvfb 虚拟显示中启动模拟 Swing 进程（不触碰真实桌面）
#   3) Attach 驱动加载 Agent：读取组件树 + 执行受控操作（填用户名/选数据中心/点登录）
#   4) 断言组件树完整且受控操作在目标进程内真实生效（状态文件）
# 退出码：0=原型通过 2=编译失败 3=Attach 失败 4=断言失败
set -u
cd "$(dirname "$0")"
rm -rf build
mkdir -p build/classes8 build/classes11 build/deb

# JVM 准备：系统 OpenJDK 可能是 headless 变体（缺 libawt_xawt.so）。
# 不做系统安装：本地复制 JVM 树，再从 apt-get download 的 openjdk-11-jre 包解包覆盖 GUI 库。
MOCK_JAVA="$(command -v java)"
if ! ls /usr/lib/jvm/*/lib/libawt_xawt.so >/dev/null 2>&1; then
  if [ ! -x build/jdk11/bin/java ]; then
    cp -a /usr/lib/jvm/java-11-openjdk-amd64 build/jdk11
    if [ ! -f build/deb/openjdk-11-jre_*.deb ]; then (cd build/deb && apt-get download openjdk-11-jre >/dev/null 2>&1); fi
    dpkg-deb -x build/deb/openjdk-11-jre_*.deb build/deb/extracted
    cp -a build/deb/extracted/usr/lib/jvm/java-11-openjdk-amd64/lib/. build/jdk11/lib/
  fi
  MOCK_JAVA="$PWD/build/jdk11/bin/java"
  echo "using local GUI JVM: $MOCK_JAVA"
fi

javac --release 8 -d build/classes8 src/easrpa/MockEasLogin.java src/easrpa/TreeDumpAgent.java || exit 2
javac -d build/classes11 src/easrpa/AttachDriver.java || exit 2
printf 'Manifest-Version: 1.0\nAgent-Class: easrpa.TreeDumpAgent\nCan-Redefine-Classes: false\nCan-Retransform-Classes: false\n\n' > build/agent.mf
jar cfm build/tree-dump-agent.jar build/agent.mf -C build/classes8 easrpa || exit 2

STATE="build/mock-eas-state.txt"
RESULT="build/agent-result.json"
rm -f "$STATE" "$RESULT" build/mock-java.pid

xvfb-run -a sh -c "echo \$\$ > build/mock-java.pid; exec '$MOCK_JAVA' -Deasrpa.statefile=$STATE -cp build/classes8 easrpa.MockEasLogin" &
sleep 5
MOCK_PID=$(cat build/mock-java.pid 2>/dev/null || true)
if [ -z "$MOCK_PID" ]; then echo "MOCK_PROCESS_NOT_STARTED" >&2; exit 3; fi
echo "mock java pid=$MOCK_PID"

java -cp build/classes11 easrpa.AttachDriver "$MOCK_PID" build/tree-dump-agent.jar "$RESULT|alice|生产中心|prototype-pass"
ATTACH_CODE=$?
kill "$MOCK_PID" 2>/dev/null || true
sleep 1
[ "$ATTACH_CODE" -eq 0 ] || { echo "ATTACH_FAILED exit=$ATTACH_CODE" >&2; exit 3; }

echo "--- agent-result.json ---"
cat "$RESULT"
echo "--- mock state ---"
cat "$STATE" || true

python3 - "$RESULT" "$STATE" <<'EOF'
import json, sys
result = json.load(open(sys.argv[1], encoding='utf-8'))
state = open(sys.argv[2], encoding='utf-8').read()
comps = [c['cls'] for w in result['windows'] for c in w['components']]
need = ['JTextField', 'JPasswordField', 'JButton', 'JComboBox']
missing = [n for n in need if n not in comps]
assert not missing, f'组件树缺组件: {missing}'
assert result['operations'], '未记录任何受控操作'
assert 'LOGIN\talice\t生产中心\ttrue' in state, f'受控操作未生效: {state!r}'
assert not result['errors'], f"Agent 报错: {result['errors']}"
print('PROTOTYPE PASS: attach + 组件树读取 + 受控操作 全部达成')
EOF
