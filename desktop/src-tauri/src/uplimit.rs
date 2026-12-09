//! Giới hạn tốc độ TẢI LÊN chung cho mọi luồng tải lên Drive (đồng bộ hợp đồng,
//! thư mục liên kết, trang Google Drive, ảnh thu nhỏ dự phòng) — studio đặt ở
//! trang Google Drive, có khung giờ (giao diện tính giờ rồi gọi `set`).
//!
//! Kiểu "xếp hàng theo thời điểm": mỗi khối xin `n` byte thì được hẹn gửi lúc
//! `next`, rồi `next` lùi thêm n / tốc độ. Nhiều luồng song song cộng lại vẫn
//! không quá tốc độ đặt. 0 = không giới hạn.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

static LIMIT: AtomicU64 = AtomicU64::new(0); // byte / giây
static NEXT: LazyLock<Mutex<Instant>> = LazyLock::new(|| Mutex::new(Instant::now()));

/// Đặt giới hạn (byte/giây, 0 = bỏ giới hạn).
pub fn set(bytes_per_sec: u64) {
    let old = LIMIT.swap(bytes_per_sec, Ordering::SeqCst);
    if old != bytes_per_sec {
        // Đổi mức → bỏ hàng đợi cũ (vừa tắt giới hạn mà còn chờ theo mức cũ thì vô lý).
        *NEXT.lock().unwrap() = Instant::now();
    }
}

pub fn get() -> u64 {
    LIMIT.load(Ordering::SeqCst)
}

/// Khối gửi mỗi lần: có giới hạn thì 1MB (đều hơn), không thì 8MB. Bội số 256KB
/// theo yêu cầu tải lên resumable của Google.
pub fn chunk_size() -> u64 {
    if get() > 0 {
        1024 * 1024
    } else {
        8 * 1024 * 1024
    }
}

/// Phải chờ bao lâu trước khi gửi `n` byte (và giữ chỗ cho `n` byte đó).
pub fn reserve(n: u64) -> Duration {
    reserve_at(n, get(), Instant::now(), &mut NEXT.lock().unwrap())
}

fn reserve_at(n: u64, limit: u64, now: Instant, next: &mut Instant) -> Duration {
    if limit == 0 || n == 0 {
        return Duration::ZERO;
    }
    let start = if *next > now { *next } else { now };
    *next = start + Duration::from_secs_f64(n as f64 / limit as f64);
    start - now
}

/// Chờ (không chặn luồng async) rồi mới gửi `n` byte.
pub async fn wait(n: u64) {
    let d = reserve(n);
    if !d.is_zero() {
        let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
    }
}

/// Bản chặn luồng (dùng trong luồng xử lý ảnh).
pub fn wait_blocking(n: u64) {
    let d = reserve(n);
    if !d.is_zero() {
        std::thread::sleep(d);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_spreads_bytes_over_time() {
        let t0 = Instant::now();
        let mut next = t0;
        // 1 MB/s: 3 khối 512KB liên tiếp → chờ 0s, 0.5s, 1s.
        let lim = 1024 * 1024;
        assert_eq!(reserve_at(512 * 1024, lim, t0, &mut next), Duration::ZERO);
        assert_eq!(reserve_at(512 * 1024, lim, t0, &mut next), Duration::from_millis(500));
        assert_eq!(reserve_at(512 * 1024, lim, t0, &mut next), Duration::from_secs(1));
        // Không giới hạn → không chờ, không giữ chỗ.
        let mut n2 = t0;
        assert_eq!(reserve_at(10 << 20, 0, t0, &mut n2), Duration::ZERO);
        assert_eq!(n2, t0);
        // Đã nghỉ lâu → không "để dành" tốc độ cho sau.
        let later = t0 + Duration::from_secs(10);
        assert_eq!(reserve_at(1024, lim, later, &mut next), Duration::ZERO);
    }
}
