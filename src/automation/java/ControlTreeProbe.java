package easrpa;

import java.awt.Component;
import java.awt.Container;
import java.awt.Dialog;
import java.awt.Frame;
import java.awt.Rectangle;
import java.awt.Window;
import java.lang.instrument.Instrumentation;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import javax.swing.AbstractButton;
import javax.swing.JComboBox;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPasswordField;
import javax.swing.SwingUtilities;
import javax.swing.text.JTextComponent;

/**
 * 只读组件树探测 Agent（S3-02 阶段 B 诊断工具）：附着到目标 JVM 后，把所有显示中的
 * Swing 窗口组件树写成 JSON 到 agentArgs 指定的文件，用于在真实 EAS 客户端上确认
 * 控件结构、核对识别策略，不承担生产登录职责（生产走 DataCenterAgent 协议）。
 *
 * 只读约束：不点击、不聚焦、不修改任何组件；输出仅包含组件的静态属性。
 * 安全约束：JTextComponent 的文本内容（用户名/版本号/密码）一律不落盘，
 * JPasswordField 只输出 password:true 标记——即使界面残留已输入的密码也不会被导出。
 *
 * 经 AttachHelper v1 明文通道使用（不带 EAS_CONTROL_KEY 环境变量时控制文件路径
 * 原样透传给 agentmain），用法：java -cp attach-helper.jar easrpa.AttachHelper
 * <pid> control-tree-probe.jar /tmp/dump.json
 *
 * 执行模型（2026-12-03 实测教训）：agentmain 必须立即返回，绝不用 invokeAndWait
 * 阻塞等待 EDT——HotSpot 的 attach listener 是单线程循环，agentmain 不返回会把
 * listener 永久占死，目标 JVM 的 jstack/jcmd/后续 attach 全部挂起。现流程：
 * agentmain 先落盘 queued 标记（驱动脚本据此区分「agent 未执行」与「EDT 阻塞」），
 * 再 invokeLater 提交 probe；EDT 空闲后执行并覆盖输出文件。EDT 若死亡则 JSON
 * 永不落盘，驱动脚本以超时+queued 状态报告，宿主 JVM 诊断通道保持可用。
 */
public final class ControlTreeProbe {
    /** 节点上限：异常客户端（或误挂到非登录进程）时避免输出无限膨胀。 */
    private static final int MAX_NODES = 20000;

    private ControlTreeProbe() {
    }

    public static void agentmain(final String agentArgs, Instrumentation instrumentation) {
        if (agentArgs == null) {
            return;
        }
        // queued 标记先行落盘：驱动脚本读到它就知道 agent 已注入、probe 在等 EDT，
        // 从而区分「attach 失败/EDT 死亡」与「EDT 忙，稍后执行」。
        write(agentArgs, "{\"queued\":true,\"thread\":\"" + escape(Thread.currentThread().getName()) + "\"}");
        final StringBuilder json = new StringBuilder(64 * 1024);
        final List<String> failures = new ArrayList<String>();
        SwingUtilities.invokeLater(new Runnable() {
            public void run() {
                try {
                    probe(json);
                } catch (Throwable error) {
                    failures.add(error.getClass().getSimpleName());
                }
                write(agentArgs, failures.isEmpty()
                        ? json.toString()
                        : "{\"error\":\"" + escape(failures.get(0)) + "\"}");
            }
        });
    }

    /** 在 EDT 上采集：遍历所有显示中的窗口，逐节点序列化。 */
    private static void probe(StringBuilder json) {
        List<Window> windows = new ArrayList<Window>();
        for (Window window : Window.getWindows()) {
            if (window.isShowing()) {
                windows.add(window);
            }
        }
        Counter counter = new Counter();
        json.append("{\"probeTime\":").append(System.currentTimeMillis())
            .append(",\"jvm\":{\"javaVersion\":\"").append(escape(System.getProperty("java.version")))
            .append("\",\"javaVendor\":\"").append(escape(System.getProperty("java.vendor")))
            .append("\"},\"windows\":[");
        for (int i = 0; i < windows.size() && !counter.overflow; i++) {
            if (i > 0) {
                json.append(',');
            }
            Window window = windows.get(i);
            json.append("{\"index\":").append(i)
                .append(",\"class\":\"").append(escape(window.getClass().getName())).append('"')
                .append(",\"title\":\"").append(escape(windowTitle(window))).append('"')
                .append(",\"name\":").append(jsonString(window.getName()))
                .append(",\"focused\":").append(window.isFocused())
                .append(",\"bounds\":").append(bounds(window))
                .append(",\"root\":");
            appendNode(json, window, counter);
            json.append('}');
        }
        json.append("],\"truncated\":").append(counter.overflow).append('}');
    }

    private static void appendNode(StringBuilder json, Component component, Counter counter) {
        if (counter.count >= MAX_NODES) {
            counter.overflow = true;
            return;
        }
        counter.count++;
        json.append("{\"class\":\"").append(escape(component.getClass().getName())).append('"')
            .append(",\"name\":").append(jsonString(component.getName()))
            .append(",\"text\":").append(jsonString(displayText(component)))
            .append(",\"password\":").append(component instanceof JPasswordField)
            .append(",\"enabled\":").append(component.isEnabled())
            .append(",\"visible\":").append(component.isVisible())
            .append(",\"editable\":").append(component instanceof JTextComponent
                    && ((JTextComponent) component).isEditable())
            .append(",\"bounds\":").append(bounds(component))
            .append(",\"tooltip\":").append(jsonString(component instanceof JComponent
                    ? ((JComponent) component).getToolTipText() : null))
            .append(",\"accessibleName\":").append(jsonString(accessibleName(component)));
        if (component instanceof JComboBox) {
            JComboBox<?> combo = (JComboBox<?>) component;
            json.append(",\"items\":[");
            for (int i = 0; i < combo.getItemCount(); i++) {
                if (i > 0) {
                    json.append(',');
                }
                json.append(jsonString(String.valueOf(combo.getItemAt(i))));
            }
            json.append("],\"selectedIndex\":").append(combo.getSelectedIndex())
                .append(",\"selectedItem\":").append(jsonString(combo.getSelectedItem() == null
                        ? null : String.valueOf(combo.getSelectedItem())));
        }
        json.append(",\"children\":[");
        if (component instanceof Container) {
            Component[] children = ((Container) component).getComponents();
            boolean first = true;
            for (Component child : children) {
                if (counter.count >= MAX_NODES) {
                    counter.overflow = true;
                    break;
                }
                if (!first) {
                    json.append(',');
                }
                first = false;
                appendNode(json, child, counter);
            }
        }
        json.append("]}");
    }

    /**
     * 只有 JLabel/AbstractButton 的显示文本属于界面识别所需的静态信息；
     * JTextComponent 的内容永不输出（密码脱敏的硬约束）。
     */
    private static String displayText(Component component) {
        if (component instanceof JLabel) {
            return ((JLabel) component).getText();
        }
        if (component instanceof AbstractButton) {
            return ((AbstractButton) component).getText();
        }
        return null;
    }

    private static String accessibleName(Component component) {
        try {
            return component.getAccessibleContext() == null
                    ? null : component.getAccessibleContext().getAccessibleName();
        } catch (Exception error) {
            return null;
        }
    }

    private static String windowTitle(Window window) {
        if (window instanceof Frame) {
            return ((Frame) window).getTitle();
        }
        if (window instanceof Dialog) {
            return ((Dialog) window).getTitle();
        }
        return null;
    }

    private static String bounds(Component component) {
        Rectangle bounds = component.getBounds();
        return "[" + bounds.x + ',' + bounds.y + ',' + bounds.width + ',' + bounds.height + ']';
    }

    private static String jsonString(String value) {
        return value == null ? "null" : '"' + escape(value) + '"';
    }

    private static String escape(String value) {
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            switch (ch) {
                case '"':
                    out.append("\\\"");
                    break;
                case '\\':
                    out.append("\\\\");
                    break;
                case '\n':
                    out.append("\\n");
                    break;
                case '\r':
                    out.append("\\r");
                    break;
                case '\t':
                    out.append("\\t");
                    break;
                default:
                    if (ch < 0x20) {
                        out.append(String.format("\\u%04x", (int) ch));
                    } else {
                        out.append(ch);
                    }
            }
        }
        return out.toString();
    }

    private static void write(String outputPath, String content) {
        PrintWriter writer = null;
        try {
            writer = new PrintWriter(Paths.get(outputPath).toFile(), "UTF-8");
            writer.write(content);
        } catch (Exception error) {
            // 输出路径不可写时无处可写，只能静默；驱动脚本会以超时报告失败。
        } finally {
            if (writer != null) {
                writer.close();
            }
        }
    }

    private static final class Counter {
        int count;
        boolean overflow;
    }
}
