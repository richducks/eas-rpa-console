package easrpa;

import javax.swing.*;
import java.awt.*;
import java.io.FileWriter;
import java.io.PrintWriter;

// S1-06 原型：模拟 EAS 登录窗口（Swing）。--release 8 编译以对齐真实 EAS 客户端 JDK 1.8 字节码基线。
// 登录按钮点击后向状态文件写入受控操作结果，供驱动脚本验证操作确实生效。
public class MockEasLogin {
    public static void main(String[] args) {
        final String stateFile = System.getProperty("easrpa.statefile", "mock-eas-state.txt");
        SwingUtilities.invokeLater(new Runnable() {
            public void run() {
                JFrame frame = new JFrame("EAS 登录");
                frame.setDefaultCloseOperation(JFrame.EXIT_ON_CLOSE);
                JPanel panel = new JPanel(new GridLayout(4, 2, 6, 6));
                final JComboBox<String> dataCenter = new JComboBox<String>(new String[]{"生产中心", "测试中心"});
                final JTextField username = new JTextField();
                final JPasswordField password = new JPasswordField();
                final JButton login = new JButton("登录");
                final JLabel status = new JLabel("待登录");
                panel.add(new JLabel("数据中心"));
                panel.add(dataCenter);
                panel.add(new JLabel("用户名"));
                panel.add(username);
                panel.add(new JLabel("密码"));
                panel.add(password);
                panel.add(login);
                panel.add(status);
                frame.getContentPane().add(panel, BorderLayout.CENTER);
                frame.pack();
                login.addActionListener(event -> {
                    status.setText("登录中:" + username.getText() + "@" + dataCenter.getSelectedItem());
                    frame.setTitle("EAS 主界面");
                    try (PrintWriter out = new PrintWriter(new FileWriter(stateFile, true))) {
                        out.println("LOGIN\t" + username.getText() + "\t" + dataCenter.getSelectedItem() + "\t" + (password.getPassword().length > 0));
                    } catch (Exception ignored) {
                        // 状态文件写入失败不影响窗口行为
                    }
                });
                frame.setVisible(true);
            }
        });
    }
}
