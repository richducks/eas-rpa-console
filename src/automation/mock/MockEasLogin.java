package easrpa.mock;

import javax.swing.*;
import java.awt.*;
import java.io.FileWriter;
import java.io.PrintWriter;

/**
 * 模拟 EAS 客户端登录窗口（纯 Swing，不连接任何服务器），在 Xvfb 中验证 DataCenterAgent 的
 * 控件识别、填表、提交与结果校验（tests/swing-agent-integration.test.js）。
 *
 * 与真实客户端保持一致的可观察行为：
 *  - 登录窗口标题与 DEFAULT_CONFIG.ui.login_window_title 相同，便于 X11 窗口探测（xwininfo/xprop）按 PID + 标题识别；
 *  - 数据中心下拉框、用户名输入框、密码框、"登录"与"取消"按钮、一个只读的版本号文本框（干扰项）；
 *  - 点击"登录"后先置为"登录中"（按钮禁用），模拟 0.8–1.2 秒的网络延迟；
 *  - 密码正确：登录窗口销毁并出现主控台窗口（无密码框、无"登录"按钮）→ Agent 判定 LOGIN_SUCCEEDED；
 *  - 密码错误：状态标签显示"用户名或密码错误"，表单保留 → Agent 判定 LOGIN_REJECTED，可直接再次登录。
 *
 * 期望密码经环境变量 EASRPA_MOCK_PASSWORD 传入（不进命令行、不落盘）；状态文件（-Deasrpa.stateFile）
 * 只记录用户名、数据中心与密码是否匹配，不记录密码本身。
 */
public final class MockEasLogin {
    public static void main(String[] args) {
        final String stateFile = System.getProperty("easrpa.stateFile", "mock-eas-state.txt");
        SwingUtilities.invokeLater(new Runnable() {
            public void run() { showLogin(stateFile); }
        });
    }

    private static void record(String stateFile, String line) {
        try (PrintWriter out = new PrintWriter(new FileWriter(stateFile, true))) {
            out.println(line + "\t" + System.currentTimeMillis());
        } catch (Exception ignored) {
            // 状态文件只供测试取证，写入失败不改变窗口行为
        }
    }

    private static void showLogin(final String stateFile) {
        final JFrame frame = new JFrame("金蝶EAS Cloud系统登录");
        frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        final JComboBox<String> dataCenter = new JComboBox<String>(new String[] {"EAS88 开发", "EAS90 测试", "EAS 生产"});
        final JTextField username = new JTextField(20);
        final JPasswordField password = new JPasswordField(20);
        final JButton login = new JButton("登录");
        final JButton cancel = new JButton("取消");
        final JLabel status = new JLabel(" ");
        final JTextField version = new JTextField("EAS 8.8 (build 2026)");
        version.setEditable(false);

        JPanel form = new JPanel(new GridLayout(4, 2, 6, 6));
        form.add(new JLabel("数据中心"));
        form.add(dataCenter);
        form.add(new JLabel("用户名"));
        form.add(username);
        form.add(new JLabel("密码"));
        form.add(password);
        form.add(version);
        form.add(status);
        JPanel buttons = new JPanel(new FlowLayout(FlowLayout.RIGHT));
        buttons.add(login);
        buttons.add(cancel);
        frame.getContentPane().add(form, BorderLayout.CENTER);
        frame.getContentPane().add(buttons, BorderLayout.SOUTH);
        frame.pack();
        frame.setVisible(true);
        record(stateFile, "READY\t" + ManagementFactoryPid.pid());

        login.addActionListener(event -> {
            final String user = username.getText();
            final String center = String.valueOf(dataCenter.getSelectedItem());
            final boolean matched = new String(password.getPassword()).equals(System.getenv("EASRPA_MOCK_PASSWORD"));
            login.setEnabled(false);
            status.setText("登录中...");
            record(stateFile, "ATTEMPT\t" + user + "\t" + center + "\t" + matched);
            // 真实客户端在此期间与服务器通信；这里用独立线程模拟延迟，再回到 EDT 更新界面。
            Thread worker = new Thread(new Runnable() {
                public void run() {
                    try { Thread.sleep(matched ? 1200 : 800); } catch (InterruptedException error) { return; }
                    SwingUtilities.invokeLater(new Runnable() {
                        public void run() {
                            if (matched) {
                                frame.dispose();
                                showMain(stateFile, user, center);
                            } else {
                                status.setText("用户名或密码错误");
                                login.setEnabled(true);
                                record(stateFile, "REJECTED\t" + user);
                            }
                        }
                    });
                }
            }, "eas-mock-login");
            worker.setDaemon(true);
            worker.start();
        });
    }

    private static void showMain(String stateFile, String user, String center) {
        JFrame main = new JFrame("金蝶EAS Cloud系统主控台");
        main.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
        main.getContentPane().add(new JLabel("主控台  " + user + " @ " + center, SwingConstants.CENTER), BorderLayout.CENTER);
        main.setSize(480, 240);
        main.setVisible(true);
        record(stateFile, "MAIN\t" + user + "\t" + center);
    }

    /** JDK 8 兼容的进程号读取（避免依赖 ProcessHandle，以便与 --release 8 字节码基线一致）。 */
    static final class ManagementFactoryPid {
        static String pid() {
            return java.lang.management.ManagementFactory.getRuntimeMXBean().getName().split("@")[0];
        }
    }
}
