package easrpa;

import javax.swing.*;
import java.awt.*;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.lang.instrument.Instrumentation;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

// S1-06 原型：Attach 后加载的树读取/受控操作 Agent。--release 8 编译，保证可加载进 JDK 1.8 目标 JVM。
// agentArgs: <输出路径>|<填充用户名(可选)>|<选择数据中心(可选)>
// 行为：在 EDT 上读取全部顶层窗口的 Swing 组件树 → 输出 JSON；按参数执行受控操作（填写/选择/点击）。
public class TreeDumpAgent {
    public static void agentmain(String args, Instrumentation inst) throws Exception {
        String[] parts = args == null ? new String[0] : args.split("\\|", -1);
        String outputPath = parts.length > 0 && !parts[0].isEmpty() ? parts[0] : "agent-result.json";
        final String fillUsername = parts.length > 1 && !parts[1].isEmpty() ? parts[1] : null;
        final String selectDataCenter = parts.length > 2 && !parts[2].isEmpty() ? parts[2] : null;
        final String fillPassword = parts.length > 3 && !parts[3].isEmpty() ? parts[3] : null;
        final Map<String, Object> result = new LinkedHashMap<String, Object>();
        final List<String> errors = new ArrayList<String>();
        final List<String> performed = new ArrayList<String>();
        try {
            SwingUtilities.invokeAndWait(new Runnable() {
                public void run() {
                    try {
                        List<Map<String, Object>> windows = new ArrayList<Map<String, Object>>();
                        JTextField usernameField = null;
                        JPasswordField passwordField = null;
                        JComboBox<?> dataCenterCombo = null;
                        JButton loginButton = null;
                        int index = 0;
                        for (Window window : Window.getWindows()) {
                            Map<String, Object> win = new LinkedHashMap<String, Object>();
                            win.put("class", window.getClass().getName());
                            win.put("title", window instanceof Frame ? ((Frame) window).getTitle() : null);
                            win.put("visible", window.isVisible());
                            List<Map<String, Object>> components = new ArrayList<Map<String, Object>>();
                            collect(window, String.valueOf(index), components);
                            win.put("components", components);
                            windows.add(win);
                            if (usernameField == null) usernameField = find(window, JTextField.class);
                            if (passwordField == null) passwordField = find(window, JPasswordField.class);
                            if (dataCenterCombo == null) dataCenterCombo = find(window, JComboBox.class);
                            // MetalComboBoxButton 继承 JButton，必须排除，否则受控点击会落在组合框按钮上
                            if (loginButton == null) {
                                loginButton = find(window, JButton.class,
                                    button -> button.getText() != null && !button.getText().isEmpty()
                                        && !button.getClass().getSimpleName().contains("ComboBoxButton"));
                            }
                            index += 1;
                        }
                        result.put("windows", windows);
                        if (fillUsername != null && usernameField != null) {
                            usernameField.setText(fillUsername);
                            performed.add("SET_TEXT:JTextField=" + fillUsername);
                        }
                        if (fillPassword != null && passwordField != null) {
                            passwordField.setText(fillPassword);
                            performed.add("SET_TEXT:JPasswordField=***");
                        }
                        if (selectDataCenter != null && dataCenterCombo != null) {
                            dataCenterCombo.setSelectedItem(selectDataCenter);
                            performed.add("SET_COMBO:" + selectDataCenter);
                        }
                        if (loginButton != null) {
                            loginButton.doClick();
                            performed.add("CLICK:" + loginButton.getText());
                        }
                    } catch (Exception e) {
                        errors.add(e.toString());
                    }
                }
            });
        } catch (Exception e) {
            errors.add(e.toString());
        }
        result.put("operations", performed);
        result.put("errors", errors);
        writeJson(outputPath, result);
    }

    private static void collect(Component component, String path, List<Map<String, Object>> out) {
        Map<String, Object> node = new LinkedHashMap<String, Object>();
        node.put("path", path);
        node.put("cls", component.getClass().getSimpleName());
        node.put("name", component.getName());
        if (component instanceof JTextField) node.put("text", ((JTextField) component).getText());
        if (component instanceof JButton) node.put("text", ((JButton) component).getText());
        if (component instanceof JLabel) node.put("text", ((JLabel) component).getText());
        node.put("enabled", component.isEnabled());
        node.put("showing", component.isShowing());
        out.add(node);
        if (component instanceof Container) {
            Component[] children = ((Container) component).getComponents();
            for (int i = 0; i < children.length; i++) collect(children[i], path + "/" + i, out);
        }
    }

    private static <T extends Component> T find(Container root, Class<T> type) {
        return find(root, type, value -> true);
    }

    private static <T extends Component> T find(Container root, Class<T> type, java.util.function.Predicate<T> matcher) {
        if (type.isInstance(root) && matcher.test(type.cast(root))) return type.cast(root);
        for (Component child : root.getComponents()) {
            if (type.isInstance(child) && matcher.test(type.cast(child))) return type.cast(child);
            if (child instanceof Container) {
                T found = find((Container) child, type, matcher);
                if (found != null) return found;
            }
        }
        return null;
    }

    private static String jsonEscape(String value) {
        StringBuilder sb = new StringBuilder();
        for (char ch : value.toCharArray()) {
            if (ch == '"') sb.append("\\\"");
            else if (ch == '\\') sb.append("\\\\");
            else if (ch == '\n') sb.append("\\n");
            else if (ch == '\r') sb.append("\\r");
            else if (ch == '\t') sb.append("\\t");
            else if (ch < 0x20) sb.append(String.format("\\u%04x", (int) ch));
            else sb.append(ch);
        }
        return sb.toString();
    }

    private static String render(Object value) {
        if (value instanceof Map) {
            StringBuilder sb = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append('"').append(jsonEscape(String.valueOf(entry.getKey()))).append("\":").append(render(entry.getValue()));
            }
            return sb.append('}').toString();
        }
        if (value instanceof List) {
            StringBuilder sb = new StringBuilder("[");
            boolean first = true;
            for (Object item : (List<?>) value) {
                if (!first) sb.append(',');
                first = false;
                sb.append(render(item));
            }
            return sb.append(']').toString();
        }
        if (value == null) return "null";
        if (value instanceof Boolean || value instanceof Number) return String.valueOf(value);
        return '"' + jsonEscape(String.valueOf(value)) + '"';
    }

    private static void writeJson(String path, Object value) throws Exception {
        File file = new File(path);
        File parent = file.getAbsoluteFile().getParentFile();
        if (parent != null) parent.mkdirs();
        Writer writer = new OutputStreamWriter(new FileOutputStream(file), "UTF-8");
        try { writer.write(render(value)); writer.write("\n"); } finally { writer.close(); }
    }
}
