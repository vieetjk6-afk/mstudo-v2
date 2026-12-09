//! Dung lượng ổ đĩa chứa một thư mục (cảnh báo ổ sắp đầy, trang Dọn ổ cứng).
//! Không thêm thư viện: Windows gọi thẳng GetDiskFreeSpaceExW (kernel32), macOS /
//! Linux đọc `df -Pk`.

use serde::Serialize;

#[derive(Serialize, Debug, PartialEq)]
pub struct Space {
    /// Byte còn trống (phần người dùng hiện tại được dùng).
    pub free: u64,
    pub total: u64,
}

#[cfg(windows)]
pub fn space(path: &str) -> Result<Space, String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(dir: *const u16, free_caller: *mut u64, total: *mut u64, free_total: *mut u64) -> i32;
    }
    let wide: Vec<u16> = std::ffi::OsStr::new(path).encode_wide().chain(std::iter::once(0)).collect();
    let (mut free, mut total, mut free_all) = (0u64, 0u64, 0u64);
    // SAFETY: chuỗi kết thúc bằng 0, ba con trỏ trỏ tới biến u64 sống suốt lời gọi.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, &mut free_all) };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(Space { free, total })
}

#[cfg(not(windows))]
pub fn space(path: &str) -> Result<Space, String> {
    let out = std::process::Command::new("df").arg("-Pk").arg(path).output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    parse_df(&String::from_utf8_lossy(&out.stdout)).ok_or_else(|| "df_parse".to_string())
}

/// `df -Pk`: dòng 2 = <thiết bị> <tổng KB> <đã dùng> <còn trống KB> <%> <điểm gắn>.
#[cfg_attr(windows, allow(dead_code))]
fn parse_df(s: &str) -> Option<Space> {
    let line = s.lines().nth(1)?;
    let f: Vec<&str> = line.split_whitespace().collect();
    // Tên thiết bị có thể chứa dấu cách → đếm từ cuối.
    if f.len() < 6 {
        return None;
    }
    let n = f.len();
    let total: u64 = f[n - 5].parse().ok()?;
    let free: u64 = f[n - 3].parse().ok()?;
    Some(Space { free: free * 1024, total: total * 1024 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn df_output() {
        let s = "Filesystem     1024-blocks      Used Available Capacity Mounted on\n/dev/disk3s5    971350180 600000000 300000000    67% /System/Volumes/Data\n";
        assert_eq!(parse_df(s), Some(Space { free: 300000000 * 1024, total: 971350180 * 1024 }));
        assert_eq!(parse_df("x\n"), None);
    }

    #[test]
    fn real_disk() {
        let s = space(".").unwrap();
        assert!(s.total > 0 && s.free <= s.total);
    }
}
