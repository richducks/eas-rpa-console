package easrpa;

import java.awt.Component;
import java.awt.Container;
import java.awt.Window;
import java.io.File;
import java.io.PrintWriter;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.lang.instrument.Instrumentation;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import javax.swing.JComboBox;
import javax.swing.AbstractButton;
import javax.swing.JPasswordField;
import javax.swing.JLabel;
import javax.swing.JTextField;
import javax.swing.SwingUtilities;

public final class DataCenterAgent {
    public static void agentmain(final String agentArgs, Instrumentation instrumentation) {
        try {
            SwingUtilities.invokeAndWait(new Runnable() {
                public void run() {
                    // 协议 v2：agentArgs 以 "v2:" 前缀内联承载控制指令（AttachHelper 已解密，明文只在内存）；
                    // 协议 v1：agentArgs 为明文控制文件路径，由本 Agent 读盘。两种载体的指令行格式相同。
                    final boolean inline = agentArgs != null && agentArgs.startsWith("v2:");
                    final List<String> lines;
                    try {
                        lines = inline
                                ? new ArrayList<String>(Arrays.asList(agentArgs.substring(3).split("\n", -1)))
                                : (Files.exists(Paths.get(agentArgs)) ? Files.readAllLines(Paths.get(agentArgs), StandardCharsets.UTF_8) : new ArrayList<String>());
                    } catch (Exception error) { writeError(agentArgs, error.getClass().getSimpleName()); return; }
                    // 结果回写目标：v2 写回指令中声明的结果文件（控制文件已被 AttachHelper 删除）；v1 沿用控制文件路径。
                    final String resultPath = inline && lines.size() > 1 ? decode(lines.get(1)) : agentArgs;
                    try {
                        if (!lines.isEmpty() && "LOGIN".equals(lines.get(0))) login(lines);
                        else if (!lines.isEmpty() && "VERIFY_LOGIN".equals(lines.get(0))) verifyLogin(lines);
                        else writeOptions(resultPath);
                    } catch (Exception error) { writeError(resultPath, error.getClass().getSimpleName()); }
                }
            });
        } catch (Exception error) {
            writeError(agentArgs, error.getClass().getSimpleName());
        }
    }

    private static boolean insideCombo(Component component) {
        Container parent = component.getParent();
        while (parent != null) {
            if (parent instanceof JComboBox) return true;
            parent = parent.getParent();
        }
        return false;
    }

    private static void collectLogin(Component component, List<JComboBox<?>> combos, List<JTextField> fields, List<AbstractButton> buttons) {
        if (!component.isVisible()) return;
        if (component instanceof JComboBox) combos.add((JComboBox<?>) component);
        if (component instanceof JTextField && !(component instanceof JPasswordField) && !insideCombo(component)) fields.add((JTextField) component);
        if (component instanceof AbstractButton) buttons.add((AbstractButton) component);
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) collectLogin(child, combos, fields, buttons);
    }

    private static String decode(String value) { return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8); }

    private static void collectLabels(Component component, List<JLabel> labels) {
        if (!component.isVisible()) return;
        if (component instanceof JLabel) labels.add((JLabel) component);
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) collectLabels(child, labels);
    }

    private static String semanticName(JTextField field) {
        StringBuilder value = new StringBuilder();
        if (field.getName() != null) value.append(' ').append(field.getName());
        if (field.getToolTipText() != null) value.append(' ').append(field.getToolTipText());
        if (field.getAccessibleContext() != null && field.getAccessibleContext().getAccessibleName() != null) value.append(' ').append(field.getAccessibleContext().getAccessibleName());
        return value.toString().toLowerCase();
    }

    private static JTextField findUsernameField(List<JTextField> fields, List<JLabel> labels) {
        for (JLabel label : labels) {
            String text = label.getText() == null ? "" : label.getText().trim().toLowerCase();
            Component target = label.getLabelFor();
            if ((text.contains("用户名") || text.contains("用户") || text.contains("账号") || text.contains("user") || text.contains("account"))
                    && target instanceof JTextField && !(target instanceof JPasswordField)) return (JTextField) target;
        }
        JTextField best = null;
        int bestScore = -1;
        for (JTextField field : fields) {
            if (!field.isEditable() || !field.isEnabled()) continue;
            String name = semanticName(field);
            int score = 1;
            if (name.contains("用户名") || name.contains("username")) score += 100;
            else if (name.contains("用户") || name.contains("账号") || name.contains("user") || name.contains("account") || name.contains("login")) score += 50;
            if (score >= bestScore) { best = field; bestScore = score; }
        }
        return best;
    }

    private static int loginButtonScore(AbstractButton button) {
        if (!button.isEnabled() || button.getText() == null) return -1;
        String text = button.getText().trim();
        if ("登录".equals(text)) return 100;
        if (text.contains("登录")) return 70;
        if ("login".equalsIgnoreCase(text) || "sign in".equalsIgnoreCase(text)) return 60;
        return -1;
    }

    private static void login(List<String> lines) {
        String outputPath = decode(lines.get(1));
        try {
            String dataCenter = decode(lines.get(2));
            String username = decode(lines.get(3));
            char[] password = decode(lines.get(4)).toCharArray();
            List<JComboBox<?>> combos = new ArrayList<JComboBox<?>>();
            List<JTextField> fields = new ArrayList<JTextField>();
            List<AbstractButton> buttons = new ArrayList<AbstractButton>();
            for (Window window : Window.getWindows()) if (window.isShowing()) collectLogin(window, combos, fields, buttons);
            JComboBox<?> targetCombo = null;
            int targetIndex = -1;
            Object targetItem = null;
            for (JComboBox<?> combo : combos) {
                for (int i = 0; i < combo.getItemCount(); i++) {
                    Object item = combo.getItemAt(i);
                    if (dataCenter.equals(String.valueOf(item))) {
                        targetCombo = combo;
                        targetIndex = i;
                        targetItem = item;
                        break;
                    }
                }
                if (targetCombo != null) break;
            }
            if (targetCombo == null) { writeError(outputPath, "DATACENTER_NOT_FOUND"); return; }
            targetCombo.setSelectedIndex(targetIndex);
            targetCombo.setSelectedItem(targetItem);
            if (!dataCenter.equals(String.valueOf(targetCombo.getSelectedItem()))) { writeError(outputPath, "DATACENTER_VERIFY_FAILED"); return; }
            List<JLabel> labels = new ArrayList<JLabel>();
            for (Window window : Window.getWindows()) if (window.isShowing()) collectLabels(window, labels);
            JTextField usernameField = findUsernameField(fields, labels);
            JPasswordField passwordField = null;
            for (Window window : Window.getWindows()) if (window.isShowing()) passwordField = findPassword(window, passwordField);
            AbstractButton loginButton = null;
            int loginButtonScore = -1;
            for (AbstractButton button : buttons) {
                int score = loginButtonScore(button);
                if (score > loginButtonScore) { loginButton = button; loginButtonScore = score; }
            }
            if (usernameField == null) { writeError(outputPath, "USERNAME_FIELD_NOT_FOUND"); return; }
            if (passwordField == null) { writeError(outputPath, "PASSWORD_FIELD_NOT_FOUND"); return; }
            if (loginButton == null) { writeError(outputPath, "LOGIN_BUTTON_NOT_FOUND"); return; }
            usernameField.setText(username);
            if (!username.equals(usernameField.getText())) { writeError(outputPath, "USERNAME_VERIFY_FAILED"); return; }
            passwordField.setText(new String(password));
            java.util.Arrays.fill(password, '\0');
            PrintWriter writer = new PrintWriter(outputPath, StandardCharsets.UTF_8.name());
            writer.println("SUBMITTED"); writer.close();
            loginButton.doClick();
        } catch (Exception error) { writeError(outputPath, error.getClass().getSimpleName()); }
    }

    private static JPasswordField findPassword(Component component, JPasswordField found) {
        if (component instanceof JPasswordField && component.isVisible() && component.isEnabled()) found = (JPasswordField) component;
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) found = findPassword(child, found);
        return found;
    }

    private static void collectText(Component component, StringBuilder text) {
        if (!component.isVisible()) return;
        if (component instanceof JLabel) text.append(' ').append(((JLabel) component).getText());
        if (component instanceof AbstractButton) text.append(' ').append(((AbstractButton) component).getText());
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) collectText(child, text);
    }

    private static void verifyLogin(List<String> lines) {
        String outputPath = decode(lines.get(1));
        try {
            // 判定顺序：① 可见文本含错误提示 → 拒绝；② 任一显示中的窗口仍带可见密码框 → 进行中（表单带验证码控件 → LOGIN_PENDING_CAPTCHA，提示人工介入）；③ 否则登录表单已消失 → 成功。
            // "登录中"状态下客户端常禁用登录按钮甚至密码框，因此不能以按钮可用与否判定成功，只看表单是否仍在。
            boolean passwordFieldVisible = false;
            boolean captchaVisible = false;
            StringBuilder visibleText = new StringBuilder();
            for (Window window : Window.getWindows()) if (window.isShowing()) {
                boolean hasPassword = hasVisiblePasswordField(window);
                passwordFieldVisible |= hasPassword;
                if (hasPassword && showsCaptchaPrompt(window)) captchaVisible = true;
                collectText(window, visibleText);
            }
            String text = visibleText.toString();
            if (text.contains("密码错误") || text.contains("密码不正确") || text.contains("用户名或密码") || text.contains("登录失败") || text.contains("认证失败")) {
                writeError(outputPath, "LOGIN_REJECTED");
            } else if (passwordFieldVisible) {
                writeLine(outputPath, captchaVisible ? "LOGIN_PENDING_CAPTCHA" : "LOGIN_PENDING");
            } else {
                writeLine(outputPath, "LOGIN_SUCCEEDED");
            }
        } catch (Exception error) { writeError(outputPath, error.getClass().getSimpleName()); }
    }

    /** 校验用：只要密码框可见即视为表单仍在，不要求可用（填表路径用 findPassword，需可用）。 */
    private static boolean hasVisiblePasswordField(Component component) {
        if (!component.isVisible()) return false;
        if (component instanceof JPasswordField) return true;
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) if (hasVisiblePasswordField(child)) return true;
        return false;
    }

    /** 验证码检测：登录窗内出现"验证码"标签或以 验证码/captcha/verifycode 命名的输入框时，提示用户人工输入。 */
    private static boolean showsCaptchaPrompt(Component component) {
        if (!component.isVisible()) return false;
        if (component instanceof JLabel) {
            String text = ((JLabel) component).getText();
            if (text != null && text.toLowerCase().contains("验证码")) return true;
        }
        if (component instanceof JTextField && !(component instanceof JPasswordField)) {
            String semantic = semanticName((JTextField) component);
            if (semantic.contains("验证码") || semantic.contains("captcha") || semantic.contains("verifycode")) return true;
        }
        if (component instanceof Container) for (Component child : ((Container) component).getComponents()) if (showsCaptchaPrompt(child)) return true;
        return false;
    }

    private static void collect(Component component, List<JComboBox<?>> combos) {
        if (component instanceof JComboBox) combos.add((JComboBox<?>) component);
        if (component instanceof Container) {
            for (Component child : ((Container) component).getComponents()) collect(child, combos);
        }
    }

    private static void writeOptions(String outputPath) {
        List<JComboBox<?>> combos = new ArrayList<JComboBox<?>>();
        for (Window window : Window.getWindows()) if (window.isShowing()) collect(window, combos);
        JComboBox<?> best = null;
        int bestScore = -1;
        for (JComboBox<?> combo : combos) {
            int score = combo.getItemCount();
            for (int i = 0; i < combo.getItemCount(); i++) {
                String text = String.valueOf(combo.getItemAt(i));
                if (text.toLowerCase().contains("eas")) score += 20;
            }
            if (score > bestScore) { best = combo; bestScore = score; }
        }
        try {
            PrintWriter writer = new PrintWriter(new File(outputPath), StandardCharsets.UTF_8.name());
            if (best == null) writer.println("ERROR:COMBO_NOT_FOUND");
            else for (int i = 0; i < best.getItemCount(); i++) {
                String value = String.valueOf(best.getItemAt(i));
                writer.println(Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8)));
            }
            writer.close();
        } catch (Exception ignored) { }
    }

    private static void writeError(String outputPath, String message) {
        writeLine(outputPath, "ERROR:" + message);
    }

    private static void writeLine(String outputPath, String message) {
        try { PrintWriter writer = new PrintWriter(outputPath, "UTF-8"); writer.println(message); writer.close(); }
        catch (Exception ignored) { }
    }
}
