//! Khởi động cùng hệ thống: app tự chạy (ẩn dưới khay, cờ `--hidden`) khi đăng
//! nhập máy. Không dùng plugin (kéo theo nâng cấp cả loạt thư viện Tauri):
//!   • Windows: giá trị "MStudo Desktop" trong HKCU\…\CurrentVersion\Run
//!     (chỉ tài khoản Windows hiện tại, không cần quyền quản trị).
//!   • macOS: LaunchAgent ~/Library/LaunchAgents/com.mstudo.desktop.plist.
//!
//! Đường dẫn app ghi vào là file đang chạy: cài bản mới vào chỗ cũ vẫn đúng.

use std::path::PathBuf;
#[cfg(any(windows, target_os = "macos"))]
use std::process::Command;

/// Cờ dòng lệnh: mở thẳng xuống khay, không hiện cửa sổ.
pub const HIDDEN_ARG: &str = "--hidden";

#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const VALUE: &str = "MStudo Desktop";
#[cfg(target_os = "macos")]
const LABEL: &str = "com.mstudo.desktop";

fn exe() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| e.to_string())
}

#[cfg(windows)]
fn reg(args: &[&str]) -> Result<std::process::Output, String> {
    use std::os::windows::process::CommandExt;
    Command::new("reg").args(args).creation_flags(0x0800_0000).output().map_err(|e| e.to_string())
}

/// Lệnh chạy ghi vào Run: "C:\…\MStudo Desktop.exe" --hidden
#[cfg_attr(not(windows), allow(dead_code))]
pub fn command_line(exe: &std::path::Path) -> String {
    format!("\"{}\" {}", exe.display(), HIDDEN_ARG)
}

#[cfg(target_os = "macos")]
fn plist_path() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("no_home")?;
    Ok(PathBuf::from(home).join("Library/LaunchAgents").join(format!("{LABEL}.plist")))
}

/// Nội dung LaunchAgent (macOS): chạy một lần khi đăng nhập.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn plist(exe: &std::path::Path) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.mstudo.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>{}</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
"#,
        esc(&exe.to_string_lossy()),
        HIDDEN_ARG
    )
}

/// Đang bật khởi động cùng máy?
pub fn enabled() -> bool {
    #[cfg(windows)]
    {
        reg(&["query", RUN_KEY, "/v", VALUE]).map(|o| o.status.success()).unwrap_or(false)
    }
    #[cfg(target_os = "macos")]
    {
        plist_path().map(|p| p.exists()).unwrap_or(false)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        false
    }
}

/// Bật / tắt. Bật lại khi đang bật = ghi đè (cập nhật đường dẫn app nếu đã đổi).
pub fn set(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let o = if on {
            let line = command_line(&exe()?);
            reg(&["add", RUN_KEY, "/v", VALUE, "/t", "REG_SZ", "/d", &line, "/f"])?
        } else {
            if !enabled() {
                return Ok(());
            }
            reg(&["delete", RUN_KEY, "/v", VALUE, "/f"])?
        };
        if !o.status.success() {
            return Err(String::from_utf8_lossy(&o.stderr).trim().to_string());
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let p = plist_path()?;
        if on {
            if let Some(d) = p.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            std::fs::write(&p, plist(&exe()?)).map_err(|e| e.to_string())?;
        } else if p.exists() {
            // Gỡ khỏi launchd phiên này (lỗi thì thôi — xoá file là đủ cho lần đăng nhập sau).
            let _ = Command::new("launchctl").args(["unload", &p.to_string_lossy()]).output();
            std::fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (on, exe);
        Err("unsupported".into())
    }
}

/// App được mở bởi khởi động cùng máy (chạy ẩn xuống khay)?
pub fn launched_hidden() -> bool {
    std::env::args().any(|a| a == HIDDEN_ARG)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn command_and_plist() {
        assert_eq!(
            command_line(Path::new(r"C:\Users\A\AppData\Local\MStudo Desktop\MStudo Desktop.exe")),
            r#""C:\Users\A\AppData\Local\MStudo Desktop\MStudo Desktop.exe" --hidden"#
        );
        let p = plist(Path::new("/Applications/MStudo & Co.app/Contents/MacOS/mstudo-desktop"));
        assert!(p.contains("<string>/Applications/MStudo &amp; Co.app/Contents/MacOS/mstudo-desktop</string>"));
        assert!(p.contains("<string>--hidden</string>"));
        assert!(p.contains("<key>RunAtLoad</key><true/>"));
    }
}
