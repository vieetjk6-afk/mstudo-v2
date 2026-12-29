// MStudo Desktop — client Windows + macOS: tự lưu hợp đồng, sao lưu dữ liệu
// studio, công cụ ảnh (chép thẻ nhớ, xuất JPG từ RAW, lọc ảnh theo tên).
// Frontend (ui/) gọi các lệnh dưới đây qua window.__TAURI__.core.invoke.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adobe;
mod autostart;
mod disk;
mod drive;
mod uplimit;
mod localsrv;
mod media;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime};
use tauri::Emitter;

#[derive(Serialize)]
struct HttpResp {
    status: u16,
    body_b64: String,
}

/// Tiến trình tải lên (phát cho frontend qua sự kiện `drive-progress`) để hiển
/// thị thanh tiến trình + thời gian dự kiến giống app Google Drive.
#[derive(Serialize, Clone)]
struct UploadProgress {
    path: String,
    uploaded: u64,
    total: u64,
}

/// Các thư mục GỐC được phép thao tác (client đặt qua `set_roots`: thư mục dữ
/// liệu + thư mục ảnh/video). Mọi lệnh đọc/ghi/xóa file phải nằm trong đây — chốt
/// chặn để dù webview bị lợi dụng cũng không đọc/ghi/xóa file ngoài vùng dữ liệu.
static ROOTS: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));
/// Thư mục / file studio TỰ CHỌN qua hộp thoại của hệ điều hành trong phiên này
/// (tải lên / tải về ở trang Google Drive). Chọn bằng tay = đồng ý cho app đọc
/// ghi ở đó; set_roots không xoá danh sách này.
static PICKED: LazyLock<Mutex<Vec<String>>> = LazyLock::new(|| Mutex::new(Vec::new()));
fn grant(p: &str) {
    if !p.is_empty() && !has_control_chars(p) {
        let mut g = PICKED.lock().unwrap();
        if !g.iter().any(|x| x == p) {
            g.push(p.to_string());
        }
    }
}

fn norm_path(p: &str) -> String {
    let mut s = p.replace('/', "\\").to_lowercase();
    // "D:\" và "D:" là cùng một gốc; bỏ dấu "\" cuối để so tiền tố nhất quán.
    while s.len() > 1 && s.ends_with('\\') {
        s.pop();
    }
    s
}

/// `np` có nằm trong gốc `root` không — so theo TỪNG THƯ MỤC chứ không theo tiền
/// tố chuỗi thô ("D:\Anh" không được tính là gốc của "D:\Anh-khac").
fn under_root(np: &str, root: &str) -> bool {
    np == root || (np.starts_with(root) && np[root.len()..].starts_with('\\'))
}

/// Đường dẫn có được phép không: không chứa "..", và nằm trong một thư mục gốc.
/// Khi CHƯA đặt gốc (mới mở app) → cho phép (tránh vỡ luồng khởi động).
fn path_allowed(path: &str) -> bool {
    if has_control_chars(path) {
        return false;
    }
    if path.split(|c| c == '\\' || c == '/').any(|seg| seg == "..") {
        return false;
    }
    let roots = ROOTS.lock().unwrap();
    if roots.is_empty() {
        return true;
    }
    let np = norm_path(path);
    roots.iter().any(|r| under_root(&np, &norm_path(r))) || PICKED.lock().unwrap().iter().any(|r| under_root(&np, &norm_path(r)))
}

/// Client khai báo các thư mục gốc được phép (thư mục lưu + thư mục ảnh/video).
#[tauri::command]
fn set_roots(paths: Vec<String>) {
    let mut roots = ROOTS.lock().unwrap();
    roots.clear();
    for p in paths {
        if !p.is_empty() && !has_control_chars(&p) {
            roots.push(p);
        }
    }
}

/// Gọi API mstudo từ phía Rust (tránh CORS của webview). Trả body dạng base64
/// để dùng được cho cả JSON lẫn file nhị phân (docx, xlsx).
#[tauri::command]
async fn http_get(url: String, token: Option<String>) -> Result<HttpResp, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.get(&url).header("User-Agent", "MStudoDesktop/0.1");
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(HttpResp {
        status,
        body_b64: base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

#[tauri::command]
async fn http_post(url: String, token: Option<String>, body_json: String) -> Result<HttpResp, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client
        .post(&url)
        .header("User-Agent", "MStudoDesktop/0.1")
        .header("Content-Type", "application/json")
        .body(body_json);
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        req = req.header("Authorization", format!("Bearer {t}"));
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(HttpResp {
        status,
        body_b64: base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

/// Hộp thoại chọn thư mục (tiêu đề tuỳ chỗ gọi).
#[tauri::command]
fn pick_folder(title: Option<String>) -> Option<String> {
    let title = title.filter(|t| !t.is_empty() && !has_control_chars(t)).unwrap_or_else(|| "Chọn thư mục lưu dữ liệu MStudo".to_string());
    rfd::FileDialog::new()
        .set_title(title)
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

/// Chọn file để tải lên Drive (nhiều file). Đường dẫn chọn được cấp quyền đọc.
#[tauri::command]
fn pick_files(title: Option<String>) -> Vec<String> {
    let title = title.filter(|t| !t.is_empty() && !has_control_chars(t)).unwrap_or_else(|| "Chọn file tải lên Drive".to_string());
    let files: Vec<String> = rfd::FileDialog::new()
        .set_title(title)
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    for f in &files {
        grant(f);
    }
    files
}

/// Chọn thư mục (tải cả thư mục lên Drive / nơi lưu file tải về). Được cấp quyền.
#[tauri::command]
fn pick_folder_grant(title: Option<String>) -> Option<String> {
    let title = title.filter(|t| !t.is_empty() && !has_control_chars(t)).unwrap_or_else(|| "Chọn thư mục".to_string());
    let p = rfd::FileDialog::new().set_title(title).pick_folder().map(|p| p.to_string_lossy().to_string())?;
    grant(&p);
    Some(p)
}

/// Hệ điều hành + dấu ngăn thư mục — giao diện dựng đường dẫn cho đúng máy.
#[derive(Serialize)]
struct PlatformInfo {
    os: &'static str,
    sep: &'static str,
}

#[tauri::command]
fn platform() -> PlatformInfo {
    PlatformInfo {
        os: std::env::consts::OS,
        sep: if cfg!(windows) { "\\" } else { "/" },
    }
}

/// Lấy đuôi file (chữ thường), rỗng nếu không có.
fn ext_lower(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Đuôi file mà app được phép GHI — chỉ tài liệu/dữ liệu, KHÔNG thực thi.
/// Nếu webview bị lợi dụng (XSS vượt CSP), đây là chốt chặn cuối để kẻ tấn công
/// không thể ghi .exe/.bat/.ps1… (vd thả vào thư mục Startup) chiếm quyền máy.
const WRITABLE_EXTS: &[&str] = &["docx", "xlsx", "json", "html", "htm", "txt", "csv", "pdf", "mstmp"];
/// Đuôi file mà app được phép ĐỌC (chỉ manifest/cache dữ liệu do app tạo) — chặn
/// đọc file lạ để lộ token/bí mật của app khác.
const READABLE_EXTS: &[&str] = &["json", "txt", "csv"];

/// Ghi file AN TOÀN: tạo thư mục cha, ghi ra .tmp rồi đổi tên — không hỏng file
/// khi mất điện giữa chừng. Nội dung nhận dạng base64 (dùng cho mọi loại file).
#[tauri::command]
fn write_file_b64(path: String, contents_b64: String) -> Result<(), String> {
    if has_control_chars(&path) || !WRITABLE_EXTS.contains(&ext_lower(&path).as_str()) {
        return Err("ext_not_allowed".to_string());
    }
    if !path_allowed(&path) {
        return Err("path_not_allowed".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(contents_b64.as_bytes())
        .map_err(|e| e.to_string())?;
    let target = PathBuf::from(&path);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = target.with_extension(format!(
        "{}.mstmp",
        target.extension().and_then(|e| e.to_str()).unwrap_or("bin")
    ));
    fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    // Windows: rename không đè file có sẵn → xóa trước (bản mới thay bản cũ cùng tên).
    let _ = fs::remove_file(&target);
    fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    // Chỉ đọc file dữ liệu app tạo (manifest/cache JSON…) trong thư mục gốc.
    if has_control_chars(&path) || !READABLE_EXTS.contains(&ext_lower(&path).as_str()) || !path_allowed(&path) {
        return Err("bad_path".to_string());
    }
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Đuôi ảnh được phép ĐỌC để tạo xem trước (thumbnail) trong lúc đồng bộ. Chỉ
/// ảnh phổ biến, nằm trong thư mục gốc; chặn đọc file lạ để lộ dữ liệu.
const PREVIEW_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif"];
/// Ảnh lớn hơn mức này → không tạo xem trước (tránh nạp cả file RAW vào RAM chỉ
/// để hiện thumbnail). Frontend sẽ hiện tên file thay cho ảnh.
const PREVIEW_MAX_BYTES: u64 = 16 * 1024 * 1024;

/// Đọc một file ảnh (đang đồng bộ) trả về base64 để frontend hiện xem trước —
/// giống app Google Drive hiển thị ảnh đang tải lên.
#[tauri::command]
fn read_image_b64(path: String) -> Result<String, String> {
    if has_control_chars(&path)
        || !PREVIEW_EXTS.contains(&ext_lower(&path).as_str())
        || !path_allowed(&path)
    {
        return Err("bad_path".to_string());
    }
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > PREVIEW_MAX_BYTES {
        return Err("too_large".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
fn delete_file(path: String) -> Result<(), String> {
    if !path_allowed(&path) {
        return Err("bad_path".to_string());
    }
    fs::remove_file(&path).map_err(|e| e.to_string())
}

/// Xóa các FILE trong thư mục cũ hơn `days` ngày (không đụng thư mục con —
/// thư mục hợp đồng không bao giờ tự xóa).
#[tauri::command]
fn cleanup_old(dir: String, days: u64) -> Result<u32, String> {
    if !path_allowed(&dir) {
        return Err("bad_path".to_string());
    }
    let cutoff = SystemTime::now() - Duration::from_secs(days * 24 * 3600);
    let mut removed = 0u32;
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(_) => return Ok(0), // thư mục chưa tồn tại → không có gì để dọn
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if let Ok(modified) = meta.modified() {
                if modified < cutoff && fs::remove_file(&p).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    Ok(removed)
}

/// Chuyển HTML hợp đồng thành PDF bằng Microsoft Edge headless (có sẵn trên
/// Windows 10/11). Trả lỗi nếu không tìm thấy Edge — frontend sẽ giữ bản HTML.
#[tauri::command]
fn edge_pdf(html_path: String, pdf_path: String) -> Result<(), String> {
    // Chỉ nhận nguồn HTML và đích PDF hợp lệ, trong thư mục gốc (tránh ghi/đọc file lạ).
    if !path_allowed(&html_path) || !path_allowed(&pdf_path) {
        return Err("bad_path".to_string());
    }
    let src_ext = ext_lower(&html_path);
    if src_ext != "html" && src_ext != "htm" {
        return Err("bad_source".to_string());
    }
    if ext_lower(&pdf_path) != "pdf" {
        return Err("bad_target".to_string());
    }
    // Windows: Edge có sẵn. macOS: Edge hoặc Chrome nếu máy đã cài (không có thì
    // giữ bản HTML dự phòng như trước).
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ];
    let edge = candidates
        .iter()
        .find(|p| Path::new(p).exists())
        .ok_or_else(|| "edge_not_found".to_string())?;
    if let Some(parent) = Path::new(&pdf_path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let url = format!("file:///{}", html_path.replace('\\', "/").trim_start_matches('/'));
    let status = std::process::Command::new(edge)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-pdf-header-footer",
            &format!("--print-to-pdf={pdf_path}"),
            &url,
        ])
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() || !Path::new(&pdf_path).exists() {
        return Err("edge_failed".to_string());
    }
    Ok(())
}

fn copy_dir_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if src.is_dir() {
            copy_dir_recursive(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

/// Di chuyển toàn bộ dữ liệu đã lưu sang thư mục mới (khi studio đổi vị trí lưu).
#[tauri::command]
fn move_dir(from: String, to: String) -> Result<(), String> {
    if !path_allowed(&from) || !path_allowed(&to) {
        return Err("bad_path".to_string());
    }
    let from_p = PathBuf::from(&from);
    let to_p = PathBuf::from(&to);
    if !from_p.exists() {
        return Ok(());
    }
    // Thử rename nhanh (cùng ổ đĩa); khác ổ thì copy + xóa.
    if fs::rename(&from_p, &to_p).is_ok() {
        return Ok(());
    }
    copy_dir_recursive(&from_p, &to_p).map_err(|e| e.to_string())?;
    fs::remove_dir_all(&from_p).map_err(|e| e.to_string())?;
    Ok(())
}

/// Tên máy (đặt tên thiết bị khi đăng ký).
#[tauri::command]
fn hostname() -> String {
    if let Ok(n) = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")) {
        return n;
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(o) = std::process::Command::new("scutil").args(["--get", "ComputerName"]).output() {
            let n = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if !n.is_empty() {
                return n;
            }
        }
        return "May Mac".to_string();
    }
    #[allow(unreachable_code)]
    "May tinh Windows".to_string()
}

/// Tự cập nhật: tải trình cài đặt (.exe) về thư mục tạm rồi chạy, và thoát app
/// để trình cài đặt ghi đè. Không cần khóa ký — dùng chính bản phát hành hiện có.
#[tauri::command]
async fn download_and_run(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // Chỉ cho phép tải bản cài từ ĐÚNG repo phát hành chính thức. Nếu không,
    // lệnh này trở thành công cụ chạy .exe tùy ý (RCE) khi JS bị lợi dụng.
    // PHẢI parse URL trước rồi mới so host/path — kiểm tra chuỗi thô có thể bị
    // qua mặt bằng "../" (vd https://github.com/OWNER/../attacker/... sẽ chuẩn
    // hoá thành host github.com nhưng path /attacker/...).
    // Hẹp tới TÊN REPO chứ không chỉ tên chủ repo: chủ tài khoản còn nhiều repo
    // khác, mỗi repo là một chỗ có thể tải file lạ về chạy.
    let parsed = reqwest::Url::parse(&url).map_err(|_| "url không hợp lệ".to_string())?;
    if parsed.scheme() != "https"
        || parsed.host_str() != Some("github.com")
        || !parsed.path().starts_with("/vieetjk6-afk/mstudo-desktop/")
    {
        return Err("nguồn cập nhật không hợp lệ".to_string());
    }
    let client = reqwest::Client::builder()
        // Asset GitHub 302 sang objects.githubusercontent.com → phải theo redirect.
        .redirect(reqwest::redirect::Policy::limited(10))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&url)
        .header("User-Agent", "MStudoDesktop/updater")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("tải lỗi HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    // File cài thật luôn > 1MB — nhỏ hơn nghĩa là tải hụt / trang lỗi.
    if bytes.len() < 1_000_000 {
        return Err(format!("tải lỗi (file quá nhỏ: {} bytes)", bytes.len()));
    }
    let mut path = std::env::temp_dir();
    // macOS: bản cài là .dmg — mở ra để studio kéo app vào Applications (app
    // chưa ký số nên không tự thay được), KHÔNG thoát app.
    #[cfg(target_os = "macos")]
    {
        if !parsed.path().to_ascii_lowercase().ends_with(".dmg") {
            return Err("bản cài macOS phải là .dmg".to_string());
        }
        path.push("MStudo-Desktop.dmg");
        std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        std::process::Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
        let _ = &app;
        return Ok(());
    }
    #[allow(unreachable_code)]
    if !parsed.path().to_ascii_lowercase().ends_with(".exe") {
        return Err("bản cài Windows phải là .exe".to_string());
    }
    path.push("MStudo-Desktop-setup.exe");
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    std::process::Command::new(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    // Cho trình cài đặt khởi động rồi thoát app (giải phóng file để ghi đè).
    std::thread::sleep(Duration::from_millis(1200));
    // Nhả khoá single-instance TRƯỚC khi thoát: trình cài đặt mở lại app ngay sau
    // khi cài xong, mà khoá còn giữ thì bản mới tưởng đã có bản khác chạy rồi tự
    // thoát — cập nhật xong lại không thấy app đâu.
    tauri_plugin_single_instance::destroy(&app);
    app.exit(0);
    Ok(())
}

/// Chặn ký tự điều khiển / xuống dòng trong tham số mở ngoài (phòng thủ chiều sâu).
fn has_control_chars(s: &str) -> bool {
    s.chars().any(|c| c.is_control())
}

/// Các giao thức được phép giao ra ngoài cho Windows mở. App giờ chỉ mở trang
/// web (mstudo trên trình duyệt, trang tải bản cài) — KHÔNG có `file:`, `ms-*:`,
/// `search-ms:`… những giao thức mở được ứng dụng hệ thống nếu JS bị lợi dụng.
const EXTERNAL_SCHEMES: &[&str] = &["http", "https"];

/// Dùng thẳng ShellExecuteW: KHÔNG qua `cmd` (chèn lệnh được qua `&`, `|`, `>`…)
/// và KHÔNG qua `explorer <url>` — explorer gặp địa chỉ có `?a=b` thì không nhận
/// ra là trang web mà mở thư mục Documents (nút "Mở cài đặt trên mstudo").
#[cfg(target_os = "windows")]
fn shell_open(url: &str) -> Result<(), String> {
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut core::ffi::c_void,
            op: *const u16,
            file: *const u16,
            params: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (op, file) = (wide("open"), wide(url));
    const SW_SHOWNORMAL: i32 = 1;
    // SAFETY: hai chuỗi UTF-16 kết thúc bằng 0 và sống tới hết lời gọi; con trỏ còn lại được phép null.
    let r = unsafe {
        ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
    };
    // Tài liệu Windows: giá trị > 32 là thành công.
    if r > 32 { Ok(()) } else { Err(format!("shell_open_{r}")) }
}

/// Giao một địa chỉ web cho hệ điều hành mở bằng trình duyệt mặc định.
fn open_external(url: &str) -> Result<(), String> {
    if has_control_chars(url) {
        return Err("bad_url".to_string());
    }
    let parsed = tauri::Url::parse(url).map_err(|_| "bad_url".to_string())?;
    if !EXTERNAL_SCHEMES.contains(&parsed.scheme()) {
        return Err("bad_url".to_string());
    }
    let target = parsed.as_str().to_string();
    #[cfg(target_os = "windows")]
    {
        return shell_open(&target);
    }
    // macOS: `open` nhận thẳng tham số, không qua shell.
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    {
        let _ = target;
        Err("unsupported".to_string())
    }
}

/// Mở liên kết bằng ứng dụng mặc định của máy (nút "Mở mstudo trên trình duyệt",
/// trang tải bản cài khi tự cập nhật hỏng).
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    open_external(&url)
}

/// Mở thư mục trong Windows Explorer.
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    // explorer <arg> sẽ CHẠY file nếu path trỏ tới .exe/UNC — chỉ cho mở THƯ MỤC.
    if has_control_chars(&path) || !Path::new(&path).is_dir() {
        return Err("bad_path".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    {
        let _ = path;
        Err("unsupported".to_string())
    }
}

/// Tạo cây thư mục (create_dir_all) cho một hợp đồng trên máy.
#[tauri::command]
fn create_dir(path: String) -> Result<(), String> {
    if !path_allowed(&path) {
        return Err("bad_path".to_string());
    }
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[derive(Serialize)]
struct DirEntryInfo {
    name: String,
    is_dir: bool,
    size: u64,
    mtime_ms: u64,
}

/// Liệt kê nội dung một thư mục (không đệ quy) — dùng để quét file cần tải lên
/// Drive (kèm size + thời điểm sửa để bỏ qua file đã tải, không đổi).
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntryInfo>, String> {
    if !path_allowed(&path) {
        return Err("bad_path".to_string());
    }
    let mut out = Vec::new();
    let rd = match fs::read_dir(&path) {
        Ok(r) => r,
        Err(_) => return Ok(out), // thư mục chưa tồn tại → rỗng
    };
    for entry in rd.flatten() {
        let md = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let mtime_ms = md
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        out.push(DirEntryInfo {
            name: entry.file_name().to_string_lossy().to_string(),
            is_dir: md.is_dir(),
            size: if md.is_file() { md.len() } else { 0 },
            mtime_ms,
        });
    }
    Ok(out)
}

#[derive(Serialize)]
struct UploadResult {
    id: String,
}

async fn parse_upload_final(resp: reqwest::Response) -> Result<UploadResult, String> {
    let status = resp.status().as_u16();
    let txt = resp.text().await.map_err(|e| e.to_string())?;
    if status != 200 && status != 201 {
        return Err(format!("final {status}"));
    }
    let v: serde_json::Value = serde_json::from_str(&txt).map_err(|e| e.to_string())?;
    let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
    if id.is_empty() {
        return Err("no_id".to_string());
    }
    Ok(UploadResult { id })
}

/// Tải MỘT file lên Google Drive. File nhỏ (≤ 8MB): một lượt multipart. File
/// lớn: phiên resumable theo khối (8MB, hoặc 1MB khi đang giới hạn tốc độ) —
/// KHÔNG nạp trọn file vào RAM, và **tiếp tục được**: URL phiên lưu ra đĩa
/// (drive::session_*), rớt mạng giữa chừng thì hỏi Google đã nhận tới đâu rồi
/// gửi tiếp; hỏng hẳn / tắt máy thì lần tải lại sau (vòng đồng bộ kế tiếp, mở
/// lại app) gửi tiếp từ byte đó. `access_token` do máy chủ mstudo cấp (scope
/// drive.file); `folder_id` là thư mục đích trên Drive của studio.
#[tauri::command]
async fn drive_upload(
    app: tauri::AppHandle,
    access_token: String,
    folder_id: String,
    file_path: String,
    name: String,
    mime: String,
) -> Result<UploadResult, String> {
    use std::io::{Read, Seek, SeekFrom};
    if !path_allowed(&file_path) || has_control_chars(&folder_id) {
        return Err("bad_path".to_string());
    }
    let meta = fs::metadata(&file_path).map_err(|e| e.to_string())?;
    let total: u64 = meta.len();
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    // Phát tiến trình cho frontend (thanh %, tốc độ, thời gian dự kiến).
    let emit = |uploaded: u64| {
        let _ = app.emit(
            "drive-progress",
            UploadProgress {
                path: file_path.clone(),
                uploaded,
                total,
            },
        );
    };
    let mime = if mime.is_empty() {
        "application/octet-stream".to_string()
    } else {
        mime
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|e| e.to_string())?;

    // File NHỎ (≤ 8MB, chủ yếu là ảnh) → multipart 1-request: tiết kiệm 1 round-trip
    // "initiate" của resumable (nhanh hơn rõ khi có hàng trăm ảnh nhỏ). Hỏng thì
    // gửi lại cả file — tối đa 8MB, không đáng giữ phiên.
    const SIMPLE_MAX: u64 = 8 * 1024 * 1024;
    if total > 0 && total <= SIMPLE_MAX {
        let data = fs::read(&file_path).map_err(|e| e.to_string())?;
        let meta_json = serde_json::to_string(&serde_json::json!({
            "name": name.clone(),
            "parents": [folder_id.clone()],
        }))
        .map_err(|e| e.to_string())?;
        // Boundary duy nhất theo thời điểm + dung lượng → gần như không thể trùng
        // với nội dung nhị phân của file.
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let boundary = format!("mstudoBoundary{nanos:x}{total:x}");
        let mut body: Vec<u8> = Vec::with_capacity(data.len() + meta_json.len() + 256);
        body.extend_from_slice(
            format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n").as_bytes(),
        );
        body.extend_from_slice(meta_json.as_bytes());
        body.extend_from_slice(format!("\r\n--{boundary}\r\nContent-Type: {mime}\r\n\r\n").as_bytes());
        body.extend_from_slice(&data);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        uplimit::wait(total).await;
        let resp = client
            .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id")
            .header("Authorization", format!("Bearer {access_token}"))
            .header("Content-Type", format!("multipart/related; boundary={boundary}"))
            .body(body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        emit(total);
        return parse_upload_final(resp).await;
    }

    // Hỏi Google phiên đã nhận tới byte nào: Ok(Ok(id)) = đã xong, Ok(Err(offset))
    // = gửi tiếp từ offset, Err = phiên hỏng / hết hạn.
    async fn probe(client: &reqwest::Client, url: &str, total: u64) -> Result<Result<UploadResult, u64>, String> {
        let r = client
            .put(url)
            .header("Content-Length", "0")
            .header("Content-Range", format!("bytes */{total}"))
            .body(Vec::<u8>::new())
            .send()
            .await
            .map_err(|e| e.to_string())?;
        match r.status().as_u16() {
            200 | 201 => parse_upload_final(r).await.map(Ok),
            308 => Ok(Err(drive::next_offset(r.headers().get("range").and_then(|v| v.to_str().ok())))),
            s => Err(format!("probe {s}")),
        }
    }

    let sess_file = app_dir(&app)?.join("upload-sessions.json");
    let key = drive::session_key(&file_path, total, mtime, &folder_id, &name);

    // 1) Phiên cũ còn dùng được → gửi tiếp từ chỗ đã dừng.
    let mut upload_url = None;
    let mut offset: u64 = 0;
    if total > 0 {
        if let Some(u) = drive::session_get(&sess_file, &key) {
            match probe(&client, &u, total).await {
                Ok(Ok(done)) => {
                    drive::session_set(&sess_file, &key, None);
                    emit(total);
                    return Ok(done);
                }
                Ok(Err(off)) => {
                    offset = off.min(total);
                    upload_url = Some(u);
                }
                Err(_) => drive::session_set(&sess_file, &key, None), // hết hạn → phiên mới
            }
        }
    }

    // 2) Chưa có → khởi tạo phiên resumable, nhận URL ở header Location, LƯU lại.
    let upload_url = match upload_url {
        Some(u) => u,
        None => {
            let body = serde_json::json!({ "name": name, "parents": [folder_id] });
            let init = client
                .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id")
                .header("Authorization", format!("Bearer {access_token}"))
                .header("Content-Type", "application/json; charset=UTF-8")
                .header("X-Upload-Content-Type", &mime)
                .header("X-Upload-Content-Length", total.to_string())
                .body(serde_json::to_string(&body).map_err(|e| e.to_string())?)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !init.status().is_success() {
                return Err(format!("init {}", init.status().as_u16()));
            }
            let u = init
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string())
                .ok_or_else(|| "no_upload_url".to_string())?;
            if total > 0 {
                drive::session_set(&sess_file, &key, Some(&u));
            }
            u
        }
    };

    // File rỗng → PUT một lần thân rỗng.
    if total == 0 {
        let resp = client
            .put(&upload_url)
            .header("Content-Length", "0")
            .body(Vec::<u8>::new())
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let r = parse_upload_final(resp).await;
        emit(0);
        return r;
    }

    if offset > 0 {
        emit(offset);
    }
    let mut f = fs::File::open(&file_path).map_err(|e| e.to_string())?;
    let mut net_fail = 0u32; // lỗi mạng liên tiếp (rớt mạng ngắn → chờ rồi gửi tiếp)

    loop {
        let chunk = uplimit::chunk_size();
        let end = std::cmp::min(offset + chunk, total);
        let len = (end - offset) as usize;
        let mut buf = vec![0u8; len];
        f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
        f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        uplimit::wait(len as u64).await;
        let range = format!("bytes {}-{}/{}", offset, end - 1, total);
        let sent = client
            .put(&upload_url)
            .header("Content-Length", len.to_string())
            .header("Content-Range", range)
            .body(buf)
            .send()
            .await;
        let resp = match sent {
            Ok(r) => r,
            Err(e) => {
                // Rớt mạng giữa khối: chờ rồi hỏi lại Google đã nhận tới đâu. Mất
                // mạng lâu (≈ 2 phút) → báo lỗi; phiên vẫn lưu, lần sau gửi tiếp.
                net_fail += 1;
                if net_fail > 6 {
                    return Err(format!("network: {e}"));
                }
                let wait = Duration::from_secs(5 * net_fail as u64);
                let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(wait)).await;
                match probe(&client, &upload_url, total).await {
                    Ok(Ok(done)) => {
                        drive::session_set(&sess_file, &key, None);
                        emit(total);
                        return Ok(done);
                    }
                    Ok(Err(off)) => offset = off.min(total),
                    Err(_) => {} // vẫn chưa có mạng → thử lại khối này
                }
                continue;
            }
        };
        net_fail = 0;
        let status = resp.status().as_u16();
        if status == 200 || status == 201 {
            drive::session_set(&sess_file, &key, None);
            emit(total);
            return parse_upload_final(resp).await;
        } else if status == 308 {
            // Google báo đã nhận tới đâu (thường = end) → gửi khối kế từ đó.
            offset = match resp.headers().get("range").and_then(|v| v.to_str().ok()) {
                Some(r) => drive::next_offset(Some(r)),
                None => end,
            };
            emit(offset); // báo tiến trình sau mỗi khối
            if offset >= total {
                return Err("incomplete".to_string());
            }
        } else if status == 404 || status == 410 {
            // Phiên hết hạn → bỏ; lần tải lại sau tạo phiên mới.
            drive::session_set(&sess_file, &key, None);
            return Err(format!("session_expired {status}"));
        } else {
            let t = resp.text().await.unwrap_or_default();
            return Err(format!("upload {status} {}", t.chars().take(200).collect::<String>()));
        }
    }
}

/// Đặt giới hạn tốc độ tải lên (byte/giây, 0 = không giới hạn).
#[tauri::command]
fn set_upload_limit(bytes_per_sec: u64) {
    uplimit::set(bytes_per_sec);
}

// ─── Trang Google Drive: duyệt / tạo thư mục / đổi tên / chuyển / tải về ─────

#[tauri::command]
async fn drive_list(access_token: String, folder_id: String, page: Option<String>) -> Result<drive::DriveList, String> {
    drive::list(&access_token, &folder_id, page).await
}

#[tauri::command]
async fn drive_meta(access_token: String, file_id: String) -> Result<drive::DriveMeta, String> {
    drive::meta(&access_token, &file_id).await
}

#[tauri::command]
async fn drive_mkdir(access_token: String, parent_id: String, name: String) -> Result<String, String> {
    drive::mkdir(&access_token, &parent_id, &name).await
}

#[tauri::command]
async fn drive_rename(access_token: String, file_id: String, name: String) -> Result<(), String> {
    drive::rename(&access_token, &file_id, &name).await
}

#[tauri::command]
async fn drive_move(access_token: String, file_id: String, from_id: String, to_id: String) -> Result<(), String> {
    drive::move_to(&access_token, &file_id, &from_id, &to_id).await
}

/// Tải một file Drive về thư mục `dest_dir` (tên trùng → "a (1).jpg"). Phát
/// "drive-download" {id, got} để giao diện vẽ tiến trình. Trả đường dẫn đã lưu.
#[tauri::command]
async fn drive_download(app: tauri::AppHandle, access_token: String, file_id: String, name: String, dest_dir: String) -> Result<String, String> {
    if !path_allowed(&dest_dir) || !Path::new(&dest_dir).is_dir() {
        return Err("bad_path".into());
    }
    let dest = drive::free_name(Path::new(&dest_dir), &name);
    let id = file_id.clone();
    let mut last = std::time::Instant::now();
    drive::download(&access_token, &file_id, &dest, |got| {
        if last.elapsed() >= Duration::from_millis(250) {
            last = std::time::Instant::now();
            let _ = app.emit("drive-download", serde_json::json!({ "id": id, "got": got }));
        }
    })
    .await?;
    Ok(dest.to_string_lossy().to_string())
}

/// Đưa MỘT file trên Drive vào thùng rác (không xoá hẳn — studio còn khôi phục
/// được 30 ngày). Dùng khi file trên máy đổi (sửa ảnh, chép lại bản đủ) và đã
/// tải bản mới lên: không bỏ bản cũ thì Drive và album có hai ảnh trùng.
/// Token scope drive.file chỉ chạm được file do chính app tải lên.
#[tauri::command]
async fn drive_trash(access_token: String, file_id: String) -> Result<(), String> {
    // ID file Drive chỉ gồm chữ, số, '-' và '_' — chặn chèn đường dẫn/tham số.
    if file_id.is_empty()
        || file_id.len() > 200
        || !file_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        || has_control_chars(&access_token)
    {
        return Err("bad_id".to_string());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .patch(format!("https://www.googleapis.com/drive/v3/files/{file_id}?supportsAllDrives=true"))
        .header("Authorization", format!("Bearer {access_token}"))
        .json(&serde_json::json!({ "trashed": true }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    // 404: file đã bị xoá / không còn quyền — coi như xong.
    if resp.status().is_success() || status == 404 {
        Ok(())
    } else {
        Err(format!("trash {status}"))
    }
}

// ─── Công cụ ảnh: chép thẻ nhớ, xuất JPG từ RAW, lọc ảnh theo tên ──────────────
// Phần xử lý file nằm ở media.rs (thuần std, có kiểm thử). Ở đây chỉ là lớp vỏ:
// kiểm tra đường dẫn được phép, chạy ở luồng nền, báo tiến trình cho giao diện.
//
// Chốt an toàn giống phần đồng bộ: chỉ ĐỌC/CHÉP file media (ảnh, RAW, video,
// .xmp) trong các thư mục gốc giao diện đã khai báo (set_roots) — không bao giờ
// chép/ghi được file chạy (.exe, .bat…), không đi ra ngoài các thư mục đó.

/// Một file media trên máy (kết quả quét).
#[derive(Serialize)]
struct MediaFile {
    path: String,
    rel: String,
    name: String,
    size: u64,
    mtime_ms: u64,
    kind: &'static str,
    /// Ngày giờ chụp từ EXIF ("YYYY-MM-DD HH:MM:SS"), chỉ khi with_meta.
    taken: Option<String>,
}

/// Quét file media trong thư mục. `with_meta` → đọc thêm ngày chụp EXIF của ảnh
/// / RAW (chép thẻ nhớ cần để chia theo ngày; lọc ảnh theo tên thì không).
#[tauri::command]
async fn media_scan(path: String, recursive: bool, with_meta: bool) -> Result<Vec<MediaFile>, String> {
    if !path_allowed(&path) || !Path::new(&path).is_dir() {
        return Err("bad_path".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        media::walk_media(Path::new(&path), recursive, 50_000)
            .into_iter()
            .map(|f| {
                let kind = media::kind_of(&f.name);
                let taken = if with_meta && matches!(kind, media::Kind::Photo | media::Kind::Raw) {
                    media::read_meta(&f.path).taken
                } else {
                    None
                };
                MediaFile {
                    path: f.path.to_string_lossy().to_string(),
                    rel: f.rel,
                    name: f.name,
                    size: f.size,
                    mtime_ms: f.mtime_ms,
                    kind: kind.as_str(),
                    taken,
                }
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Một việc chép / xuất: file nguồn → thư mục đích, tên file đích.
#[derive(Deserialize, Clone)]
struct MediaJob {
    src: String,
    dst_dir: String,
    name: String,
}

#[derive(Serialize, Clone)]
struct MediaJobResult {
    src: String,
    /// "copied" | "existed" | "error"
    status: &'static str,
    dest: String,
    error: String,
    width: u16,
    height: u16,
}

/// Tiến trình một đợt chép/xuất (sự kiện `media-progress`).
#[derive(Serialize, Clone)]
struct MediaProgress {
    task: String,
    done: usize,
    total: usize,
    bytes: u64,
    total_bytes: u64,
    current: String,
}

static MEDIA_CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Dừng đợt chép / xuất đang chạy (file đang chép dở được bỏ, không để lại file cụt).
#[tauri::command]
fn media_cancel() {
    MEDIA_CANCEL.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Tên file đích hợp lệ: chỉ là TÊN (không có thư mục, không ".."), là file media.
fn plain_media_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !has_control_chars(name)
        && !name.contains(['/', '\\', ':'])
        && name != "."
        && name != ".."
        && media::is_media(name)
}

fn job_allowed(j: &MediaJob, need_ext: Option<&str>) -> Result<(), String> {
    if !media::is_media(&j.src) || !path_allowed(&j.src) {
        return Err("bad_source".to_string());
    }
    if !path_allowed(&j.dst_dir) || has_control_chars(&j.dst_dir) {
        return Err("bad_target".to_string());
    }
    if !plain_media_name(&j.name) {
        return Err("bad_name".to_string());
    }
    if let Some(e) = need_ext {
        if media::ext_lower(&j.name) != e {
            return Err("bad_name".to_string());
        }
    }
    Ok(())
}

/// Chạy một đợt việc trên `workers` luồng, phát tiến trình, trả kết quả từng việc.
fn run_media_jobs(
    app: tauri::AppHandle,
    task: String,
    jobs: Vec<MediaJob>,
    workers: usize,
    work: impl Fn(&MediaJob, &mut dyn FnMut(u64)) -> MediaJobResult + Sync,
) -> Vec<MediaJobResult> {
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    MEDIA_CANCEL.store(false, Ordering::Relaxed);
    let total = jobs.len();
    let total_bytes: u64 = jobs.iter().map(|j| fs::metadata(&j.src).map(|m| m.len()).unwrap_or(0)).sum();
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let bytes_done = AtomicU64::new(0);
    let last_emit = Mutex::new(std::time::Instant::now() - Duration::from_secs(1));
    let results: Mutex<Vec<Option<MediaJobResult>>> = Mutex::new(vec![None; total]);
    let emit = |current: &str, inflight: u64, force: bool| {
        let mut le = last_emit.lock().unwrap();
        if !force && le.elapsed() < Duration::from_millis(250) {
            return;
        }
        *le = std::time::Instant::now();
        let _ = app.emit(
            "media-progress",
            MediaProgress {
                task: task.clone(),
                done: done.load(Ordering::Relaxed),
                total,
                bytes: bytes_done.load(Ordering::Relaxed) + inflight,
                total_bytes,
                current: current.to_string(),
            },
        );
    };
    std::thread::scope(|s| {
        for _ in 0..workers.clamp(1, 10).min(total.max(1)) {
            s.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= total {
                    break;
                }
                let j = &jobs[i];
                let r = if MEDIA_CANCEL.load(Ordering::Relaxed) {
                    MediaJobResult { src: j.src.clone(), status: "error", dest: String::new(), error: "cancelled".into(), width: 0, height: 0 }
                } else {
                    // Ảnh hỏng làm bộ giải mã gãy (panic) chỉ tính là MỘT ảnh lỗi, không kéo cả đợt chết theo.
                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(j, &mut |b| emit(&j.name, b, false)))).unwrap_or_else(|_| MediaJobResult {
                        src: j.src.clone(), status: "error", dest: String::new(), error: "bad_file".into(), width: 0, height: 0,
                    })
                };
                bytes_done.fetch_add(fs::metadata(&j.src).map(|m| m.len()).unwrap_or(0), Ordering::Relaxed);
                done.fetch_add(1, Ordering::Relaxed);
                results.lock().unwrap()[i] = Some(r);
                emit(&j.name, 0, false);
            });
        }
    });
    emit("", 0, true);
    results.into_inner().unwrap().into_iter().flatten().collect()
}

/// Chép file media (thẻ nhớ → máy, lọc ảnh → thư mục mới). Không bao giờ ghi đè,
/// không xoá gì ở nguồn; `verify` → đọc lại từng bản chép và so với bản gốc.
#[tauri::command]
async fn media_copy(app: tauri::AppHandle, task: String, jobs: Vec<MediaJob>, verify: bool, workers: Option<usize>) -> Result<Vec<MediaJobResult>, String> {
    for j in &jobs {
        job_allowed(j, None)?;
    }
    let workers = workers.unwrap_or(2);
    tauri::async_runtime::spawn_blocking(move || {
        run_media_jobs(app, task, jobs, workers, |j, progress| {
            match media::copy_verified(Path::new(&j.src), Path::new(&j.dst_dir), &j.name, verify, progress) {
                Ok(media::CopyOutcome::Copied(d)) => MediaJobResult { src: j.src.clone(), status: "copied", dest: d.to_string_lossy().to_string(), error: String::new(), width: 0, height: 0 },
                Ok(media::CopyOutcome::Existed(d)) => MediaJobResult { src: j.src.clone(), status: "existed", dest: d.to_string_lossy().to_string(), error: String::new(), width: 0, height: 0 },
                Err(e) => MediaJobResult { src: j.src.clone(), status: "error", dest: String::new(), error: e, width: 0, height: 0 },
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

// ─── Tối ưu Adobe ─────────────────────────────────────────────────────────

/// Thông tin máy + Adobe (CPU, RAM, card đồ hoạ, ổ đĩa, catalog, cache…).
#[tauri::command]
async fn adobe_info() -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(adobe::machine_info).await.unwrap_or(serde_json::Value::Null)
}

/// Một thao tác tối ưu (xem adobe::apply). Trả giá trị cũ để khôi phục.
#[tauri::command]
async fn adobe_apply(action: String, arg: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || adobe::apply(&action, &arg.unwrap_or(serde_json::Value::Null)))
        .await
        .map_err(|e| e.to_string())?
}

/// Theo dõi Lightroom mở → sau `delay` giây tắt app nền đã chọn (+ ưu tiên CPU).
#[tauri::command]
fn adobe_watch(app: tauri::AppHandle, enabled: bool, delay: u64, names: Vec<String>, priority: bool) {
    adobe::set_watch(&app, enabled, delay, names, priority);
}

// ─── Album từ máy studio ──────────────────────────────────────────────────

fn app_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let d = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Bật máy chủ ảnh (127.0.0.1) với khoá ký của studio + các album đã đăng.
#[tauri::command]
fn local_start(app: tauri::AppHandle, secret: String, albums: Vec<localsrv::AlbumRoot>) -> Result<(), String> {
    for a in &albums {
        let mount_bad = a.mount.as_deref().is_some_and(|m| !localsrv::valid_mount(m));
        if !path_allowed(&a.base) || has_control_chars(&a.base) || mount_bad || a.dirs.iter().any(|d| localsrv::safe_rel(d).is_none()) {
            return Err("bad_album_root".into());
        }
    }
    localsrv::configure(&secret, app_dir(&app)?.join("album-cache"), albums)?;
    localsrv::start()
}

/// Tải cloudflared (bản chính thức của Cloudflare trên GitHub) vào thư mục app.
#[tauri::command]
async fn local_tunnel_install(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app_dir(&app)?;
    let bin = localsrv::cloudflared_path(&dir);
    let url = localsrv::cloudflared_url();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(url).header("User-Agent", "MStudoDesktop/cloudflared").send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("tải cloudflared lỗi HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() < 5_000_000 {
        return Err("tải cloudflared hụt".into());
    }
    if url.ends_with(".tgz") {
        let tgz = dir.join("cloudflared.tgz");
        fs::write(&tgz, &bytes).map_err(|e| e.to_string())?;
        let ok = std::process::Command::new("tar").arg("-xzf").arg(&tgz).arg("-C").arg(&dir).status().map(|s| s.success()).unwrap_or(false);
        let _ = fs::remove_file(&tgz);
        if !ok || !bin.exists() {
            return Err("giải nén cloudflared lỗi".into());
        }
    } else {
        let tmp = dir.join("cloudflared.download");
        fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        localsrv::tunnel_stop();
        fs::rename(&tmp, &bin).map_err(|e| e.to_string())?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&bin, fs::Permissions::from_mode(0o755));
        let _ = std::process::Command::new("xattr").arg("-d").arg("com.apple.quarantine").arg(&bin).status();
    }
    Ok(())
}

#[tauri::command]
fn local_tunnel_start(app: tauri::AppHandle, token: String) -> Result<(), String> {
    if token.len() < 40 || token.len() > 4000 || has_control_chars(&token) {
        return Err("bad_token".into());
    }
    localsrv::tunnel_start(localsrv::cloudflared_path(&app_dir(&app)?), token)
}

#[tauri::command]
fn local_tunnel_stop() {
    localsrv::tunnel_stop();
}

#[derive(Serialize)]
struct LocalStatus {
    installed: bool,
    #[serde(flatten)]
    st: localsrv::TunnelStatus,
}

#[tauri::command]
fn local_status(app: tauri::AppHandle) -> LocalStatus {
    let installed = app_dir(&app).map(|d| localsrv::cloudflared_path(&d).exists()).unwrap_or(false);
    LocalStatus { installed, st: localsrv::status() }
}

#[derive(Serialize)]
struct CacheInfo {
    files: u64,
    bytes: u64,
}

/// Dung lượng bộ nhớ đệm ảnh nhỏ của máy chủ ảnh.
#[tauri::command]
async fn local_cache_info(app: tauri::AppHandle) -> Result<CacheInfo, String> {
    let cache = app_dir(&app)?.join("album-cache");
    let (files, bytes) = tauri::async_runtime::spawn_blocking(move || localsrv::cache_usage(&cache)).await.map_err(|e| e.to_string())?;
    Ok(CacheInfo { files, bytes })
}

/// Dọn bộ nhớ đệm ảnh nhỏ (không đụng ảnh gốc, ảnh trên Drive). Trả số byte đã giải phóng.
#[tauri::command]
async fn local_cache_clear(app: tauri::AppHandle) -> Result<u64, String> {
    let cache = app_dir(&app)?.join("album-cache");
    tauri::async_runtime::spawn_blocking(move || localsrv::clear_cache(&cache)).await.map_err(|e| e.to_string())?
}

/// Chuẩn bị ảnh để đăng album: tạo sẵn ảnh lưới + ảnh xem (cache máy chủ ảnh);
/// có `dst_dir` = địa chỉ phiên tải Drive → tạo ảnh thu nhỏ 1280px và tải thẳng
/// lên Drive mstudo (kết quả: `dest` = id file Drive).
#[tauri::command]
async fn local_prepare(app: tauri::AppHandle, task: String, jobs: Vec<MediaJob>) -> Result<Vec<MediaJobResult>, String> {
    for j in &jobs {
        if !path_allowed(&j.src) || !matches!(media::kind_of(&j.src), media::Kind::Photo | media::Kind::Raw) {
            return Err("bad_source".into());
        }
        if !j.dst_dir.is_empty() {
            let u = reqwest::Url::parse(&j.dst_dir).map_err(|_| "bad_session".to_string())?;
            if u.scheme() != "https" || u.host_str() != Some("www.googleapis.com") || !u.path().starts_with("/upload/drive/v3/files") {
                return Err("bad_session".into());
            }
        }
    }
    let cache = app_dir(&app)?.join("album-cache");
    tauri::async_runtime::spawn_blocking(move || {
        let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(120)).build().ok();
        // Nhiều luồng hơn số ô giải mã: luồng đang chờ tải ảnh thu nhỏ lên Drive
        // (mạng) không giữ ô giải mã, nên CPU vẫn chạy kín trong lúc chờ mạng.
        let workers = localsrv::decode_slots() + 4;
        run_media_jobs(app, task, jobs, workers, |j, _| {
            let fail = |e: String| MediaJobResult { src: j.src.clone(), status: "error", dest: String::new(), error: e, width: 0, height: 0 };
            let up = !j.dst_dir.is_empty();
            let bytes = match localsrv::prepare_variants(&cache, Path::new(&j.src), up) {
                Ok(b) => b,
                Err(e) => return fail(e),
            };
            let (Some(bytes), Some(client)) = (bytes, client.as_ref()) else {
                return MediaJobResult { src: j.src.clone(), status: "copied", dest: String::new(), error: String::new(), width: 0, height: 0 };
            };
            uplimit::wait_blocking(bytes.len() as u64);
            match client.put(&j.dst_dir).header("Content-Type", "image/jpeg").body(bytes).send() {
                Ok(r) if r.status().is_success() => match r.json::<serde_json::Value>() {
                    Ok(v) => match v["id"].as_str() {
                        Some(id) => MediaJobResult { src: j.src.clone(), status: "copied", dest: id.to_string(), error: String::new(), width: 0, height: 0 },
                        None => fail("drive_no_id".into()),
                    },
                    Err(e) => fail(e.to_string()),
                },
                Ok(r) => fail(format!("drive HTTP {}", r.status().as_u16())),
                Err(e) => fail(e.to_string()),
            }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// Xuất JPEG nhúng sẵn trong file RAW (không giải mã lại, chất lượng giữ nguyên).
/// Đích đã có file cùng tên → giữ file cũ, báo "existed" (không ghi đè).
#[tauri::command]
async fn raw_to_jpeg(app: tauri::AppHandle, task: String, jobs: Vec<MediaJob>, workers: Option<usize>) -> Result<Vec<MediaJobResult>, String> {
    for j in &jobs {
        job_allowed(j, Some("jpg"))?;
        if media::kind_of(&j.src) != media::Kind::Raw {
            return Err("not_raw".to_string());
        }
    }
    let workers = workers.unwrap_or(3);
    tauri::async_runtime::spawn_blocking(move || {
        run_media_jobs(app, task, jobs, workers, |j, progress| {
            let fail = |e: String| MediaJobResult { src: j.src.clone(), status: "error", dest: String::new(), error: e, width: 0, height: 0 };
            let target = Path::new(&j.dst_dir).join(&j.name);
            if target.exists() {
                return MediaJobResult { src: j.src.clone(), status: "existed", dest: target.to_string_lossy().to_string(), error: String::new(), width: 0, height: 0 };
            }
            let ex = match media::extract_raw_jpeg(Path::new(&j.src)) {
                Ok(x) => x,
                Err(e) => return fail(e),
            };
            if let Err(e) = fs::create_dir_all(&j.dst_dir) {
                return fail(e.to_string());
            }
            let tmp = Path::new(&j.dst_dir).join(format!(".{}.mstmp", j.name));
            if let Err(e) = fs::write(&tmp, &ex.bytes).and_then(|_| fs::rename(&tmp, &target)) {
                let _ = fs::remove_file(&tmp);
                return fail(e.to_string());
            }
            // Giữ ngày sửa của file RAW → phần mềm xếp theo ngày vẫn đúng thứ tự.
            if let (Ok(m), Ok(f)) = (fs::metadata(&j.src).and_then(|m| m.modified()), fs::File::options().write(true).open(&target)) {
                let _ = f.set_modified(m);
            }
            progress(fs::metadata(&j.src).map(|m| m.len()).unwrap_or(0));
            MediaJobResult { src: j.src.clone(), status: "copied", dest: target.to_string_lossy().to_string(), error: String::new(), width: ex.width, height: ex.height }
        })
    })
    .await
    .map_err(|e| e.to_string())
}

// ─── Phát hiện thẻ nhớ ───────────────────────────────────────────────────────
// Mỗi 3 giây xem có ổ mới gắn vào không (Windows: các ký tự ổ; macOS: /Volumes).
// Ổ mới có thư mục DCIM → báo giao diện (`card-inserted`), giao diện hỏi studio
// có chép không. Không tự chép bất cứ thứ gì.

#[derive(Serialize, Clone)]
struct CardInfo {
    path: String,
    label: String,
}

#[cfg(windows)]
mod win_drives {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
        fn SetErrorMode(mode: u32) -> u32;
    }
    /// Không hiện hộp thoại "There is no disk in the drive" khi đọc khe thẻ trống.
    pub fn quiet_errors() {
        unsafe {
            SetErrorMode(0x0001 | 0x8000);
        }
    }
    pub fn roots() -> Vec<String> {
        let mask = unsafe { GetLogicalDrives() };
        (0..26u8)
            .filter(|i| mask & (1 << i) != 0)
            .map(|i| format!("{}:\\", (b'A' + i) as char))
            .filter(|r| !r.eq_ignore_ascii_case("C:\\"))
            .collect()
    }
}

fn mounted_volumes() -> Vec<String> {
    #[cfg(windows)]
    {
        return win_drives::roots();
    }
    #[allow(unreachable_code)]
    {
        let base = if cfg!(target_os = "macos") { "/Volumes" } else { "/media" };
        fs::read_dir(base)
            .map(|rd| {
                rd.flatten()
                    .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                    .map(|e| e.path().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// Thẻ nhớ = ổ có thư mục DCIM ở gốc.
fn card_at(root: &str) -> Option<CardInfo> {
    let dcim = Path::new(root).join("DCIM");
    if !dcim.is_dir() {
        return None;
    }
    let label = Path::new(root)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| root.trim_end_matches(['\\', '/']).to_string());
    Some(CardInfo { path: root.to_string(), label })
}

/// Các thẻ nhớ đang cắm (mở công cụ là thấy ngay, không chờ sự kiện).
#[tauri::command]
fn list_cards() -> Vec<CardInfo> {
    mounted_volumes().iter().filter_map(|r| card_at(r)).collect()
}

fn start_card_watch(app: &tauri::AppHandle) {
    #[cfg(windows)]
    win_drives::quiet_errors();
    let handle = app.clone();
    std::thread::spawn(move || {
        let mut known: std::collections::HashSet<String> = mounted_volumes().into_iter().collect();
        loop {
            std::thread::sleep(Duration::from_secs(3));
            let now: std::collections::HashSet<String> = mounted_volumes().into_iter().collect();
            for v in now.difference(&known) {
                // Ổ vừa gắn có thể chưa đọc được ngay — thử vài lần.
                let mut found = None;
                for _ in 0..5 {
                    found = card_at(v);
                    if found.is_some() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(800));
                }
                if let Some(c) = found {
                    let _ = handle.emit("card-inserted", c);
                }
            }
            known = now;
        }
    });
}

/// Khởi động cùng hệ thống: đang bật chưa.
#[tauri::command]
fn autostart_get() -> bool {
    autostart::enabled()
}

/// Bật / tắt khởi động cùng hệ thống (chạy ẩn dưới khay khi đăng nhập máy).
/// Dung lượng ổ chứa thư mục (cảnh báo ổ sắp đầy). Chỉ thư mục được phép.
#[tauri::command]
fn disk_space(path: String) -> Result<disk::Space, String> {
    if !path_allowed(&path) {
        return Err("bad_path".to_string());
    }
    disk::space(&path)
}

#[tauri::command]
fn autostart_set(on: bool) -> Result<bool, String> {
    autostart::set(on)?;
    Ok(autostart::enabled())
}

/// Đưa cửa sổ chính hiện lên (từ khay hệ thống) và focus.
fn show_main(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Người dùng mở app lần nữa trong khi nó ĐANG chạy ngầm dưới khay.
///
/// Không chặn thì Windows mở thêm hẳn một tiến trình: thêm một biểu tượng khay
/// (mở mấy lần thì khay đầy icon — đúng cái studio nhìn thấy), và tệ hơn, thêm
/// một engine đồng bộ chạy song song ghi vào cùng thư mục dữ liệu. Nên: bản
/// đang chạy hiện lên trước, còn bản vừa mở tự thoát (plugin single-instance lo).
fn focus_running_app(app: &tauri::AppHandle) {
    show_main(app);
}

/// Tạo biểu tượng khay hệ thống + menu (Mở / Đồng bộ ngay / Thoát). Để app chạy
/// ngầm dưới khay: đóng cửa sổ chỉ ẩn đi, engine đồng bộ vẫn tiếp tục.
fn setup_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show_i = MenuItem::with_id(app, "show", "Mở bảng điều khiển", true, None::<&str>)?;
    let web_i = MenuItem::with_id(app, "web", "Mở mstudo trên trình duyệt", true, None::<&str>)?;
    let sync_i = MenuItem::with_id(app, "sync", "Đồng bộ ngay", true, None::<&str>)?;
    let quit_i = MenuItem::with_id(app, "quit", "Thoát", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_i, &web_i, &sync_i, &quit_i])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("MStudo Desktop — đang chạy ngầm")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "web" => {
                if let Some(w) = tauri::Manager::get_webview_window(app, "main") {
                    let _ = w.eval("window.openWebApp && window.openWebApp()");
                }
            }
            "sync" => {
                show_main(app);
                if let Some(w) = tauri::Manager::get_webview_window(app, "main") {
                    // Gọi engine đồng bộ ở frontend (hàm toàn cục trong app.js).
                    let _ = w.eval("window.syncAllNow && window.syncAllNow()");
                }
            }
            "quit" => {
                // Tắt cloudflared trước — không để tiến trình con mồ côi.
                localsrv::tunnel_stop();
                app.exit(0)
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // Bấm trái vào biểu tượng khay → mở lại bảng điều khiển.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// Hiện cửa sổ chính (cắm thẻ nhớ lúc app đang ở khay → hiện lên để hỏi).
#[tauri::command]
fn show_window(app: tauri::AppHandle) {
    show_main(&app);
}

/// Đổi chú thích (tooltip) của biểu tượng khay.
///
/// Chạy ngầm nghĩa là studio không mở bảng điều khiển, nên mọi thứ ghi ra nhật ký
/// trong bảng đó đều vô hình. Khay là chỗ DUY NHẤT nhìn thấy được — đưa trạng thái
/// đồng bộ (và lỗi thiếu thư mục gốc) lên đây thì mới có cách biết vì sao im lặng.
#[tauri::command]
fn set_tray_tooltip(app: tauri::AppHandle, text: String) {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(text));
    }
}

/// Theo dõi thư mục gốc ảnh/video bằng cơ chế của hệ điều hành (ReadDirectoryChangesW
/// trên Windows) thay vì để webview quét ổ đĩa theo nhịp dày. Có file mới/đổi →
/// bật cờ; luồng bơm gộp lại và báo webview (`__mstudoFsChange`) tối đa 5 giây
/// một lần. Manifest do chính app ghi (mstudo-drive.json) không tính.
static WATCHER: LazyLock<Mutex<Option<notify::RecommendedWatcher>>> = LazyLock::new(|| Mutex::new(None));
static FS_DIRTY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static FS_PUMP: std::sync::Once = std::sync::Once::new();

#[tauri::command]
fn watch_dir(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use notify::{EventKind, RecursiveMode, Watcher};
    let mut slot = WATCHER.lock().unwrap();
    *slot = None; // bỏ theo dõi cũ (đổi thư mục / tắt)
    if path.is_empty() {
        return Ok(());
    }
    if !path_allowed(&path) || !Path::new(&path).is_dir() {
        return Err("thư mục không hợp lệ".into());
    }
    let mut w = notify::recommended_watcher(|res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if !matches!(ev.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        let ours = ev.paths.iter().all(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case("mstudo-drive.json"))
        });
        if !ev.paths.is_empty() && !ours {
            FS_DIRTY.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    })
    .map_err(|e| e.to_string())?;
    w.watch(Path::new(&path), RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *slot = Some(w);
    drop(slot);
    FS_PUMP.call_once(|| {
        use tauri::Manager;
        let handle = app.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(5));
            if FS_DIRTY.swap(false, std::sync::atomic::Ordering::Relaxed) {
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.eval("window.__mstudoFsChange && window.__mstudoFsChange()");
                }
            }
        });
    });
    Ok(())
}

/// Nhịp nền do RUST phát, thay cho setInterval trong webview.
///
/// Bảng điều khiển ẩn xuống khay nghĩa là WebView2 bị che, và Chromium bóp nghẹt
/// (có lúc dừng hẳn) mọi bộ đếm giờ của trang bị che. Hệ quả: studio dùng desktop
/// như app studio thì engine đồng bộ gần như không chạy — thư mục trên máy không
/// bao giờ được tạo. Luồng Rust không bị bóp, nên nó tự gọi hàm đồng bộ bên
/// trong webview theo nhịp cố định, kể cả khi cửa sổ đang ẩn.
fn start_background_tick(app: &tauri::AppHandle) {
    use tauri::Manager;
    let handle = app.clone();
    std::thread::spawn(move || {
        // Chờ webview nạp xong app.js trước nhịp đầu tiên.
        std::thread::sleep(std::time::Duration::from_secs(20));
        loop {
            if let Some(w) = handle.get_webview_window("main") {
                let _ = w.eval("window.__mstudoTick && window.__mstudoTick()");
            }
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    });
}

fn main() {
    tauri::Builder::default()
        // PHẢI đăng ký đầu tiên (yêu cầu của plugin): chốt chỉ cho MỘT bản app
        // chạy mỗi lúc. Lần mở thứ hai chỉ đánh thức bản đang chạy rồi tự thoát.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_running_app(app);
        }))
        .setup(|app| {
            // Cửa sổ tạo ẩn (tauri.conf.json "visible": false): mở bình thường thì
            // hiện ngay; khởi động cùng máy (--hidden) thì nằm yên dưới khay.
            if !autostart::launched_hidden() {
                show_main(app.handle());
            }
            setup_tray(app.handle())?;
            start_background_tick(app.handle());
            start_card_watch(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Bấm dấu × ở cửa sổ chính → ẩn xuống khay thay vì thoát (engine đồng
            // bộ ảnh/hợp đồng vẫn chạy ngầm). Thoát hẳn bằng menu khay "Thoát".
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            http_get,
            http_post,
            pick_folder,
            write_file_b64,
            read_text,
            read_image_b64,
            path_exists,
            delete_file,
            cleanup_old,
            edge_pdf,
            move_dir,
            hostname,
            open_folder,
            open_url,
            download_and_run,
            create_dir,
            list_dir,
            drive_upload,
            drive_trash,
            set_roots,
            set_tray_tooltip,
            watch_dir,
            platform,
            media_scan,
            media_copy,
            media_cancel,
            raw_to_jpeg,
            list_cards,
            show_window,
            adobe_info,
            adobe_apply,
            adobe_watch,
            local_start,
            local_tunnel_install,
            local_tunnel_start,
            local_tunnel_stop,
            local_status,
            local_cache_info,
            local_cache_clear,
            local_prepare,
            autostart_get,
            autostart_set,
            disk_space,
            pick_files,
            pick_folder_grant,
            drive_list,
            drive_meta,
            drive_mkdir,
            drive_rename,
            drive_move,
            drive_download,
            set_upload_limit
        ])
        .run(tauri::generate_context!())
        .expect("Không khởi động được MStudo Desktop");
}
