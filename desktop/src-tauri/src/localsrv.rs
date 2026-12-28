// Album từ máy studio — máy chủ ảnh nhỏ CHẠY TRÊN MÁY STUDIO + cloudflared.
//
//   Khách → https://sa-xxxx.<tên miền mstudo> → Cloudflare → cloudflared (máy
//   studio) → 127.0.0.1:47811 (máy chủ này) → file ảnh trong thư mục hợp đồng.
//
// An toàn:
//  - Chỉ nghe 127.0.0.1 (máy khác trong mạng LAN không gọi thẳng được); chỉ đọc.
//  - Mỗi link ảnh mang KHOÁ KÝ của album (HMAC-SHA256 bằng khoá bí mật máy chủ
//    mstudo cấp riêng cho studio) → chỉ album đã đăng ảnh mới đọc được, và chỉ
//    trong các thư mục con của hợp đồng đã đăng (JPG Goc, File ChinhSua…).
//  - Đường dẫn: không "..", không đường dẫn tuyệt đối, so thư mục sau khi
//    chuẩn hoá (canonicalize) — symlink trỏ ra ngoài cũng bị chặn.
//  - Chỉ file media (ảnh / video); ảnh thu nhỏ từ JPEG/PNG, hoặc từ ảnh JPEG
//    nhúng sẵn trong file RAW (studio cho khách xem cả RAW).
//
//   GET /ping                                   → {"ok":true}
//   GET /a/<album>/<khoá>/t/<đường dẫn>          → ảnh lưới ≤ 480px (cache)
//   GET /a/<album>/<khoá>/m/<đường dẫn>          → ảnh xem ≤ 2048px (cache)
//   GET /a/<album>/<khoá>/f/<đường dẫn>          → file gốc (có Range); RAW → ảnh JPEG nhúng
//   GET /a/<album>/<khoá>/d/<đường dẫn>          → tải file gốc (attachment)

use crate::media;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::{HashMap, VecDeque};
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex, RwLock};
use std::time::{Duration, Instant};

pub const PORT: u16 = 47811;
pub const THUMB_GRID: u32 = 480;
pub const THUMB_VIEW: u32 = 2048;
/// Ảnh thu nhỏ dự phòng tải lên Drive mstudo (studio tắt đồng bộ Drive).
pub const THUMB_FALLBACK: u32 = 1280;

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct AlbumRoot {
    pub album_id: String,
    /// Thư mục hợp đồng trên máy (hoặc thư mục ảnh studio tự chọn khi có `mount`).
    pub base: String,
    /// Thư mục con được phục vụ, vd ["Photo/JPG Goc"].
    #[serde(default)]
    pub dirs: Vec<String>,
    /// Thư mục studio TỰ CHỌN (không theo cây hợp đồng): link ảnh là
    /// "<mount>/<đường dẫn trong base>" (vd "_chon/IMG_1.JPG", "_chon/1/IMG_2.JPG"
    /// — thư mục con thành mục riêng trong album).
    #[serde(default)]
    pub mount: Option<String>,
}

/// Tên mount hợp lệ: một cấp, chữ/số/_/-.
pub fn valid_mount(m: &str) -> bool {
    !m.is_empty() && m.len() <= 40 && m.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Đường dẫn tương đối (tính từ `base`) mà một gốc chịu phục vụ cho link này.
pub fn root_rel(root: &AlbumRoot, parts: &[String]) -> Option<Vec<String>> {
    match &root.mount {
        // Thư mục con được (mục album), trừ thư mục/file ẩn (".xxx").
        Some(m) => (parts.len() >= 2 && parts[0].eq_ignore_ascii_case(m) && parts[1..].iter().all(|p| !p.starts_with('.'))).then(|| parts[1..].to_vec()),
        None => in_dirs(parts, &root.dirs).then(|| parts.to_vec()),
    }
}

struct State {
    secret: Vec<u8>,
    /// Một album có thể lấy ảnh từ nhiều gốc (thư mục chọn ảnh + giao khách).
    albums: HashMap<String, Vec<AlbumRoot>>,
    cache: PathBuf,
}

static STATE: LazyLock<RwLock<Option<State>>> = LazyLock::new(|| RwLock::new(None));
static STARTED: AtomicBool = AtomicBool::new(false);
pub static SERVED: AtomicU64 = AtomicU64::new(0);
pub static SERVED_BYTES: AtomicU64 = AtomicU64::new(0);

// ─── Phần thuần (có unit test) ─────────────────────────────────────────────

/// Khoá ký link của một album — trùng khớp albumToken() phía máy chủ
/// (src/lib/local-album.ts): hex(HMAC-SHA256(khoá, "album:<id>"))[..32].
pub fn album_token(secret: &[u8], album_id: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret).expect("hmac key");
    mac.update(format!("album:{album_id}").as_bytes());
    hex::encode(mac.finalize().into_bytes())[..32].to_string()
}

/// So sánh không lộ thời gian (khoá ký).
fn ct_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Đường dẫn tương đối an toàn ("/" ngăn cách): không rỗng, không ".", "..",
/// không ổ đĩa / tuyệt đối, không ký tự điều khiển.
pub fn safe_rel(rel: &str) -> Option<Vec<String>> {
    if rel.is_empty() || rel.len() > 600 || rel.contains('\\') || rel.contains(':') || rel.chars().any(|c| c.is_control()) {
        return None;
    }
    let parts: Vec<String> = rel.split('/').map(String::from).collect();
    if parts.iter().any(|p| p.is_empty() || p == "." || p == "..") {
        return None;
    }
    Some(parts)
}

/// Thư mục con đã đăng có chứa đường dẫn này không (so theo từng cấp, không
/// phân biệt hoa thường — Windows/macOS).
pub fn in_dirs(parts: &[String], dirs: &[String]) -> bool {
    dirs.iter().any(|d| {
        let dp: Vec<&str> = d.split('/').filter(|s| !s.is_empty()).collect();
        !dp.is_empty() && parts.len() > dp.len() && dp.iter().zip(parts).all(|(a, b)| a.eq_ignore_ascii_case(b) || a.to_lowercase() == b.to_lowercase())
    })
}

/// "bytes=a-b" | "bytes=a-" | "bytes=-n" → (đầu, cuối) tính cả hai đầu.
pub fn parse_range(h: &str, len: u64) -> Option<(u64, u64)> {
    let r = h.trim().strip_prefix("bytes=")?;
    if r.contains(',') || len == 0 {
        return None;
    }
    let (a, b) = r.split_once('-')?;
    let (start, end) = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 {
            return None;
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let s: u64 = a.parse().ok()?;
        let e: u64 = if b.is_empty() { len - 1 } else { b.parse::<u64>().ok()?.min(len - 1) };
        (s, e)
    };
    if start > end || start >= len {
        return None;
    }
    Some((start, end))
}

fn mime_of(name: &str) -> &'static str {
    match media::ext_lower(name).as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "heic" | "heif" | "hif" => "image/heic",
        "tif" | "tiff" => "image/tiff",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}

fn thumbable(name: &str) -> bool {
    matches!(media::ext_lower(name).as_str(), "jpg" | "jpeg" | "png") || is_raw(name)
}

fn is_raw(name: &str) -> bool {
    media::kind_of(name) == media::Kind::Raw
}

// ─── Ảnh thu nhỏ ───────────────────────────────────────────────────────────

/// Giới hạn số ảnh giải mã cùng lúc (ảnh 45MP giải mã ~135MB RAM): theo số
/// nhân CPU (chừa một nhân cho máy chạy việc khác), tối thiểu 2, tối đa 6.
struct Sem {
    n: Mutex<usize>,
    cv: Condvar,
}
pub fn decode_slots() -> usize {
    let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    cores.saturating_sub(1).clamp(2, 6)
}
static DECODE: LazyLock<Sem> = LazyLock::new(|| Sem { n: Mutex::new(decode_slots()), cv: Condvar::new() });
struct Permit;
fn acquire() -> Permit {
    let mut n = DECODE.n.lock().unwrap();
    while *n == 0 {
        n = DECODE.cv.wait(n).unwrap();
    }
    *n -= 1;
    Permit
}
impl Drop for Permit {
    fn drop(&mut self) {
        *DECODE.n.lock().unwrap() += 1;
        DECODE.cv.notify_one();
    }
}

fn decode_oriented(path: &Path) -> Result<image::DynamicImage, String> {
    let img = if is_raw(&path.to_string_lossy()) {
        // RAW: trình duyệt không đọc được → dùng ảnh JPEG lớn nhất máy ảnh nhúng sẵn.
        let jpeg = media::extract_raw_jpeg(path)?.bytes;
        image::load_from_memory_with_format(&jpeg, image::ImageFormat::Jpeg).map_err(|e| e.to_string())?
    } else {
        image::ImageReader::open(path)
            .map_err(|e| e.to_string())?
            .with_guessed_format()
            .map_err(|e| e.to_string())?
            .decode()
            .map_err(|e| e.to_string())?
    };
    let o = media::read_meta(path).orientation;
    Ok(match o {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    })
}

fn encode_jpeg(img: &image::DynamicImage, max: u32, quality: u8) -> Result<Vec<u8>, String> {
    let small = if img.width() > max || img.height() > max { img.thumbnail(max, max) } else { img.clone() };
    let rgb = small.to_rgb8();
    let mut buf = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality)
        .encode_image(&rgb)
        .map_err(|e| e.to_string())?;
    Ok(buf)
}

fn cache_file(cache: &Path, path: &Path, max: u32) -> PathBuf {
    let md = std::fs::metadata(path).ok();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().hash(&mut h);
    md.as_ref().map(|m| m.len()).hash(&mut h);
    md.and_then(|m| m.modified().ok()).map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)).hash(&mut h);
    max.hash(&mut h);
    let k = format!("{:016x}", h.finish());
    cache.join("thumbs").join(&k[..2]).join(format!("{k}.jpg"))
}

fn write_cache(file: &Path, bytes: &[u8]) {
    if let Some(d) = file.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let tmp = file.with_extension("tmp");
    if std::fs::write(&tmp, bytes).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
}

/// Dung lượng bộ nhớ đệm ảnh nhỏ: (số file, số byte).
pub fn cache_usage(cache: &Path) -> (u64, u64) {
    fn walk(d: &Path, acc: &mut (u64, u64), depth: u8) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() && depth < 3 {
                walk(&e.path(), acc, depth + 1);
            } else if ft.is_file() {
                acc.0 += 1;
                acc.1 += e.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    let mut acc = (0, 0);
    walk(&cache.join("thumbs"), &mut acc, 0);
    acc
}

/// Xoá bộ nhớ đệm ảnh nhỏ (chỉ thư mục `thumbs` do app tạo; ảnh gốc không đụng tới).
/// Máy chủ ảnh tự tạo lại khi khách xem. Trả số byte đã giải phóng.
pub fn clear_cache(cache: &Path) -> Result<u64, String> {
    let (_, bytes) = cache_usage(cache);
    let dir = cache.join("thumbs");
    if dir.exists() {
        // Đổi tên trước rồi xoá: ảnh đang ghi dở không lẫn vào thư mục mới.
        let old = cache.join(format!("thumbs-old-{}", std::process::id()));
        let target = if std::fs::rename(&dir, &old).is_ok() { old } else { dir };
        std::fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    }
    // Dọn cả bản cũ còn sót (lần xoá trước bị ngắt).
    if let Ok(rd) = std::fs::read_dir(cache) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().starts_with("thumbs-old-") {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }
    Ok(bytes)
}

fn quality_for(max: u32) -> u8 {
    if max <= THUMB_GRID {
        78
    } else {
        84
    }
}

/// Ảnh thu nhỏ (có cache trên ổ).
pub fn thumb_cached(cache: &Path, path: &Path, max: u32) -> Result<Vec<u8>, String> {
    let f = cache_file(cache, path, max);
    if let Ok(b) = std::fs::read(&f) {
        return Ok(b);
    }
    let _p = acquire();
    if let Ok(b) = std::fs::read(&f) {
        return Ok(b);
    }
    let img = decode_oriented(path)?;
    let bytes = encode_jpeg(&img, max, quality_for(max))?;
    write_cache(&f, &bytes);
    Ok(bytes)
}

/// Giải mã MỘT lần → ghi sẵn ảnh lưới + ảnh xem vào cache, trả ảnh dự phòng
/// (1280px) nếu `fallback` để tải lên Drive mstudo.
pub fn prepare_variants(cache: &Path, path: &Path, fallback: bool) -> Result<Option<Vec<u8>>, String> {
    let grid = cache_file(cache, path, THUMB_GRID);
    let view = cache_file(cache, path, THUMB_VIEW);
    if !fallback && grid.exists() && view.exists() {
        return Ok(None);
    }
    let _p = acquire();
    let img = decode_oriented(path)?;
    // Thu về 2048px MỘT lần rồi lấy ảnh 1280/480 từ bản đó: thu nhỏ từ ảnh gốc
    // 24–45MP mỗi cỡ một lần tốn gấp ba (đo: ~0,84s → ~0,64s mỗi ảnh 24MP).
    let img = if img.width() > THUMB_VIEW || img.height() > THUMB_VIEW { img.thumbnail(THUMB_VIEW, THUMB_VIEW) } else { img };
    drop(_p);
    if !view.exists() {
        write_cache(&view, &encode_jpeg(&img, THUMB_VIEW, quality_for(THUMB_VIEW))?);
    }
    if !grid.exists() {
        write_cache(&grid, &encode_jpeg(&img, THUMB_GRID, quality_for(THUMB_GRID))?);
    }
    if fallback {
        Ok(Some(encode_jpeg(&img, THUMB_FALLBACK, 72)?))
    } else {
        Ok(None)
    }
}

// ─── Máy chủ HTTP ──────────────────────────────────────────────────────────

pub fn configure(secret_hex: &str, cache: PathBuf, albums: Vec<AlbumRoot>) -> Result<(), String> {
    let secret = hex::decode(secret_hex.trim()).map_err(|_| "bad_secret".to_string())?;
    if secret.len() < 16 {
        return Err("bad_secret".into());
    }
    let mut map: HashMap<String, Vec<AlbumRoot>> = HashMap::new();
    for a in albums {
        map.entry(a.album_id.clone()).or_default().push(a);
    }
    *STATE.write().unwrap() = Some(State { secret, albums: map, cache });
    Ok(())
}

pub fn running() -> bool {
    STARTED.load(Ordering::SeqCst)
}

/// Mở máy chủ (một lần cho cả phiên app). Lỗi = cổng đang bị chiếm.
pub fn start() -> Result<(), String> {
    if STARTED.load(Ordering::SeqCst) {
        return Ok(());
    }
    let server = tiny_http::Server::http(("127.0.0.1", PORT)).map_err(|e| format!("port_busy: {e}"))?;
    STARTED.store(true, Ordering::SeqCst);
    let server = Arc::new(server);
    for _ in 0..8 {
        let s = server.clone();
        std::thread::spawn(move || {
            while let Ok(req) = s.recv() {
                handle(req);
            }
        });
    }
    Ok(())
}

type Resp = tiny_http::Response<Box<dyn Read + Send>>;

fn header(k: &str, v: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("header")
}

fn plain(status: u16, body: &str) -> Resp {
    let data = body.as_bytes().to_vec();
    let len = data.len();
    tiny_http::Response::new(
        tiny_http::StatusCode(status),
        vec![header("Content-Type", "text/plain; charset=utf-8"), header("Cache-Control", "no-store"), header("Access-Control-Allow-Origin", "*")],
        Box::new(std::io::Cursor::new(data)) as Box<dyn Read + Send>,
        Some(len),
        None,
    )
}

fn common(mut r: Resp) -> Resp {
    r.add_header(header("Access-Control-Allow-Origin", "*"));
    r.add_header(header("Cross-Origin-Resource-Policy", "cross-origin"));
    r.add_header(header("X-Content-Type-Options", "nosniff"));
    r
}

/// Tìm file của một yêu cầu ảnh. Lỗi = mã HTTP.
fn resolve(album: &str, token: &str, rel: &str) -> Result<(PathBuf, PathBuf), u16> {
    let g = STATE.read().unwrap();
    let st = g.as_ref().ok_or(503u16)?;
    let roots = st.albums.get(album).ok_or(404u16)?;
    if !ct_eq(&album_token(&st.secret, album), token) {
        return Err(403);
    }
    let rel = percent_decode(rel).ok_or(400u16)?;
    let parts = safe_rel(&rel).ok_or(400u16)?;
    if !media::is_media(parts.last().map(String::as_str).unwrap_or("")) {
        return Err(404);
    }
    for a in roots {
        let Some(sub) = root_rel(a, &parts) else { continue };
        let base = PathBuf::from(&a.base);
        let mut p = base.clone();
        for s in &sub {
            p.push(s);
        }
        let (Ok(real), Ok(real_base)) = (p.canonicalize(), base.canonicalize()) else { continue };
        if real.starts_with(&real_base) && real.is_file() {
            return Ok((real, st.cache.clone()));
        }
    }
    Err(404)
}

fn ascii_name(name: &str) -> String {
    name.chars().map(|c| if c.is_ascii_alphanumeric() || "._- ".contains(c) { c } else { '_' }).collect()
}

fn serve_file(path: &Path, range: Option<&str>, download: bool) -> Resp {
    let Ok(mut f) = std::fs::File::open(path) else { return plain(404, "not found") };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut headers = vec![
        header("Content-Type", mime_of(&name)),
        header("Accept-Ranges", "bytes"),
        header("Cache-Control", "public, max-age=3600"),
    ];
    if download {
        let enc: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"._-".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        headers.push(header("Content-Disposition", &format!("attachment; filename=\"{}\"; filename*=UTF-8''{}", ascii_name(&name), enc)));
    }
    let (status, start, n) = match range.and_then(|h| parse_range(h, len)) {
        Some((s, e)) => {
            headers.push(header("Content-Range", &format!("bytes {s}-{e}/{len}")));
            (206, s, e - s + 1)
        }
        None if range.is_some() && len > 0 => {
            return common(tiny_http::Response::new(
                tiny_http::StatusCode(416),
                vec![header("Content-Range", &format!("bytes */{len}"))],
                Box::new(std::io::empty()) as Box<dyn Read + Send>,
                Some(0),
                None,
            ));
        }
        None => (200, 0, len),
    };
    if f.seek(SeekFrom::Start(start)).is_err() {
        return plain(500, "seek");
    }
    SERVED_BYTES.fetch_add(n, Ordering::Relaxed);
    common(tiny_http::Response::new(tiny_http::StatusCode(status), headers, Box::new(f.take(n)) as Box<dyn Read + Send>, Some(n as usize), None))
}

fn serve_bytes(bytes: Vec<u8>) -> Resp {
    let len = bytes.len();
    SERVED_BYTES.fetch_add(len as u64, Ordering::Relaxed);
    common(tiny_http::Response::new(
        tiny_http::StatusCode(200),
        vec![header("Content-Type", "image/jpeg"), header("Cache-Control", "public, max-age=86400")],
        Box::new(std::io::Cursor::new(bytes)) as Box<dyn Read + Send>,
        Some(len),
        None,
    ))
}

fn route(url: &str, range: Option<&str>) -> Resp {
    let path = url.split('?').next().unwrap_or("");
    if path == "/ping" {
        return plain(200, "{\"ok\":true}");
    }
    // /a/<album>/<khoá>/<kiểu>/<đường dẫn…>
    let Some(rest) = path.strip_prefix("/a/") else { return plain(404, "not found") };
    let mut it = rest.splitn(4, '/');
    let (Some(album), Some(token), Some(kind), Some(rel)) = (it.next(), it.next(), it.next(), it.next()) else {
        return plain(404, "not found");
    };
    let (file, cache) = match resolve(album, token, rel) {
        Ok(x) => x,
        Err(code) => return plain(code, "denied"),
    };
    SERVED.fetch_add(1, Ordering::Relaxed);
    let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    match kind {
        "t" | "m" => {
            if !thumbable(&name) {
                return serve_file(&file, range, false);
            }
            match thumb_cached(&cache, &file, if kind == "t" { THUMB_GRID } else { THUMB_VIEW }) {
                Ok(b) => serve_bytes(b),
                Err(_) if is_raw(&name) => plain(404, "no preview"),
                Err(_) => serve_file(&file, range, false),
            }
        }
        // Xem ảnh nét của RAW = JPEG nhúng (kèm EXIF hướng xoay); tải về ("d") mới là file RAW.
        "f" if is_raw(&name) => match media::extract_raw_jpeg(&file) {
            Ok(x) => serve_bytes(x.bytes),
            Err(_) => plain(404, "no preview"),
        },
        "f" => serve_file(&file, range, false),
        "d" => serve_file(&file, range, true),
        _ => plain(404, "not found"),
    }
}

fn handle(req: tiny_http::Request) {
    let method = req.method().clone();
    let resp = if method == tiny_http::Method::Get || method == tiny_http::Method::Head {
        let range = req.headers().iter().find(|h| h.field.equiv("Range")).map(|h| h.value.as_str().to_string());
        route(req.url(), range.as_deref())
    } else if method == tiny_http::Method::Options {
        common(plain(204, ""))
    } else {
        plain(405, "method")
    };
    let _ = req.respond(resp);
}

// ─── cloudflared ───────────────────────────────────────────────────────────

struct Tunnel {
    child: Option<Child>,
    want: Option<String>,
    log: VecDeque<String>,
    connected: bool,
    started: Option<Instant>,
}
static TUNNEL: LazyLock<Mutex<Tunnel>> = LazyLock::new(|| Mutex::new(Tunnel { child: None, want: None, log: VecDeque::new(), connected: false, started: None }));
static TUNNEL_WATCH: std::sync::Once = std::sync::Once::new();

pub fn cloudflared_path(dir: &Path) -> PathBuf {
    dir.join(if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" })
}

pub fn cloudflared_url() -> &'static str {
    if cfg!(windows) {
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    } else if cfg!(target_arch = "aarch64") {
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz"
    } else {
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz"
    }
}

fn push_log(line: String) {
    let mut t = TUNNEL.lock().unwrap();
    if line.contains("Registered tunnel connection") || line.contains("Connection registered") {
        t.connected = true;
    }
    if line.contains("Unauthorized") || line.contains("Failed to") && line.contains("connection") {
        t.connected = false;
    }
    // Không giữ token nếu cloudflared in ra.
    let clean = if line.contains("token") { "(dòng có token — đã ẩn)".to_string() } else { line };
    t.log.push_back(clean.chars().take(300).collect());
    while t.log.len() > 60 {
        t.log.pop_front();
    }
}

fn spawn_cloudflared(bin: &Path, token: &str) -> Result<Child, String> {
    let mut c = Command::new(bin);
    c.args(["tunnel", "--no-autoupdate", "--protocol", "auto", "run"])
        // Token qua biến môi trường — không lộ trong danh sách tiến trình.
        .env("TUNNEL_TOKEN", token)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let mut child = c.spawn().map_err(|e| e.to_string())?;
    if let Some(err) = child.stderr.take() {
        std::thread::spawn(move || {
            use std::io::BufRead;
            for line in std::io::BufReader::new(err).lines().map_while(Result::ok) {
                push_log(line);
            }
        });
    }
    Ok(child)
}

/// Chạy cloudflared với token của studio; tự chạy lại nếu nó thoát.
pub fn tunnel_start(bin: PathBuf, token: String) -> Result<(), String> {
    if !bin.exists() {
        return Err("cloudflared_missing".into());
    }
    {
        let mut t = TUNNEL.lock().unwrap();
        if t.want.as_deref() == Some(token.as_str()) && t.child.is_some() {
            return Ok(());
        }
        if let Some(mut c) = t.child.take() {
            let _ = c.kill();
        }
        t.child = Some(spawn_cloudflared(&bin, &token)?);
        t.want = Some(token);
        t.connected = false;
        t.started = Some(Instant::now());
    }
    TUNNEL_WATCH.call_once(move || {
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(10));
            let mut t = TUNNEL.lock().unwrap();
            let Some(token) = t.want.clone() else { continue };
            let exited = match t.child.as_mut() {
                Some(c) => c.try_wait().map(|s| s.is_some()).unwrap_or(true),
                None => true,
            };
            if exited {
                t.connected = false;
                t.log.push_back("cloudflared đã dừng — chạy lại…".into());
                if let Ok(c) = spawn_cloudflared(&bin, &token) {
                    t.child = Some(c);
                    t.started = Some(Instant::now());
                }
            }
        });
    });
    Ok(())
}

pub fn tunnel_stop() {
    let mut t = TUNNEL.lock().unwrap();
    t.want = None;
    t.connected = false;
    if let Some(mut c) = t.child.take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

#[derive(Serialize)]
pub struct TunnelStatus {
    pub server: bool,
    pub running: bool,
    pub connected: bool,
    pub uptime_s: u64,
    pub served: u64,
    pub served_mb: f64,
    pub albums: usize,
    pub log: Vec<String>,
}

pub fn status() -> TunnelStatus {
    let mut t = TUNNEL.lock().unwrap();
    let running = match t.child.as_mut() {
        Some(c) => matches!(c.try_wait(), Ok(None)),
        None => false,
    };
    TunnelStatus {
        server: running_server(),
        running,
        connected: running && t.connected,
        uptime_s: t.started.map(|s| s.elapsed().as_secs()).unwrap_or(0),
        served: SERVED.load(Ordering::Relaxed),
        served_mb: (SERVED_BYTES.load(Ordering::Relaxed) as f64 / 1_048_576.0 * 10.0).round() / 10.0,
        albums: STATE.read().unwrap().as_ref().map(|s| s.albums.len()).unwrap_or(0),
        log: t.log.iter().rev().take(12).cloned().collect(),
    }
}

fn running_server() -> bool {
    running()
}

#[cfg(test)]
mod tests {
    #[test]
    fn cache_usage_and_clear() {
        let d = std::env::temp_dir().join(format!("mstudo-cache-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("thumbs").join("ab")).unwrap();
        std::fs::write(d.join("thumbs").join("ab").join("x.jpg"), vec![0u8; 100]).unwrap();
        std::fs::write(d.join("thumbs").join("ab").join("y.jpg"), vec![0u8; 50]).unwrap();
        std::fs::write(d.join("khac.txt"), b"giu").unwrap();
        assert_eq!(cache_usage(&d), (2, 150));
        assert_eq!(clear_cache(&d).unwrap(), 150);
        assert_eq!(cache_usage(&d), (0, 0));
        assert!(d.join("khac.txt").exists());
        assert!(!d.join("thumbs").exists());
        assert_eq!(clear_cache(&d).unwrap(), 0);
        let _ = std::fs::remove_dir_all(&d);
    }

    use super::*;

    #[test]
    fn token_matches_server() {
        // Cùng phép tính với albumToken() trong src/lib/local-album.ts (Node crypto):
        // createHmac("sha256", Buffer.from("00"*32,"hex")).update("album:abc").digest("hex").slice(0,32)
        let t = album_token(&[0u8; 32], "abc");
        assert_eq!(t, "847bc6489f846b591d0102a21957d02f");
        assert_ne!(t, album_token(&[1u8; 32], "abc"));
    }

    #[test]
    fn rejects_traversal() {
        assert!(safe_rel("Photo/JPG Goc/A.JPG").is_some());
        for bad in ["../x.jpg", "Photo/../../a.jpg", "/etc/passwd", "C:/x.jpg", "a\\b.jpg", "a//b.jpg", "./a.jpg", ""] {
            assert!(safe_rel(bad).is_none(), "{bad}");
        }
        assert_eq!(percent_decode("JPG%20Goc/%C3%A1.jpg").as_deref(), Some("JPG Goc/á.jpg"));
        assert!(percent_decode("%zz").is_none());
    }

    #[test]
    fn only_published_dirs() {
        let dirs = vec!["Photo/JPG Goc".to_string()];
        let p = |s: &str| safe_rel(s).unwrap();
        assert!(in_dirs(&p("Photo/JPG Goc/A.JPG"), &dirs));
        assert!(in_dirs(&p("photo/jpg goc/A.JPG"), &dirs));
        assert!(!in_dirs(&p("Photo/Raw/A.CR3"), &dirs));
        assert!(!in_dirs(&p("Photo/JPG Goc"), &dirs));
        assert!(!in_dirs(&p("Photo/JPG Gocx/A.JPG"), &dirs));
    }

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=0-5000", 1000), Some((0, 999)));
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=0-1,5-6", 1000), None);
    }

    #[test]
    fn raw_uses_embedded_jpeg() {
        let dir = std::env::temp_dir().join(format!("mstudo-raw-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let img = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(900, 600, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, 90])));
        let jpeg = encode_jpeg(&img, 900, 90).unwrap();
        // "RAW" tối thiểu: dữ liệu bất kỳ + ảnh JPEG nhúng ở giữa.
        let mut raw = vec![0x11u8; 4096];
        raw.extend_from_slice(&jpeg);
        raw.extend(vec![0x22u8; 4096]);
        let f = dir.join("A.NEF");
        std::fs::write(&f, &raw).unwrap();
        let t = thumb_cached(&dir.join("cache"), &f, THUMB_GRID).unwrap();
        let t = image::load_from_memory(&t).unwrap();
        assert_eq!((t.width(), t.height()), (480, 320));
        assert!(prepare_variants(&dir.join("cache"), &f, true).unwrap().is_some());
        // RAW không có ảnh nhúng: báo lỗi, không treo / không trả rác.
        let bad = dir.join("B.CR3");
        std::fs::write(&bad, vec![0u8; 2048]).unwrap();
        assert!(thumb_cached(&dir.join("cache"), &bad, THUMB_GRID).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn serves_only_signed_album_files() {
        let dir = std::env::temp_dir().join(format!("mstudo-ls-{}", std::process::id()));
        let base = dir.join("HD");
        std::fs::create_dir_all(base.join("Photo/JPG Goc")).unwrap();
        std::fs::create_dir_all(base.join("Photo/Raw")).unwrap();
        std::fs::write(base.join("Photo/JPG Goc/A.JPG"), b"jpeg").unwrap();
        std::fs::write(base.join("Photo/Raw/A.CR3"), b"raw").unwrap();
        let secret = "11".repeat(32);
        let chon = dir.join("Khach chon");
        std::fs::create_dir_all(chon.join("con")).unwrap();
        std::fs::write(chon.join("B.JPG"), b"jpeg").unwrap();
        std::fs::write(chon.join("con/C.JPG"), b"jpeg").unwrap();
        configure(
            &secret,
            dir.join("cache"),
            vec![
                AlbumRoot { album_id: "al1".into(), base: base.to_string_lossy().into(), dirs: vec!["Photo/JPG Goc".into()], mount: None },
                AlbumRoot { album_id: "al1".into(), base: chon.to_string_lossy().into(), dirs: vec![], mount: Some("_chon".into()) },
            ],
        )
        .unwrap();
        let tok = album_token(&hex::decode(&secret).unwrap(), "al1");
        assert!(resolve("al1", &tok, "Photo/JPG%20Goc/A.JPG").is_ok());
        assert_eq!(resolve("al1", "0".repeat(32).as_str(), "Photo/JPG%20Goc/A.JPG").err(), Some(403));
        assert_eq!(resolve("al1", &tok, "Photo/Raw/A.CR3").err(), Some(404));
        assert_eq!(resolve("al1", &tok, "Photo/JPG%20Goc/../Raw/A.CR3").err(), Some(400));
        assert_eq!(resolve("al2", &tok, "Photo/JPG%20Goc/A.JPG").err(), Some(404));
        // Thư mục tự chọn: file trong thư mục và thư mục con, qua tên mount.
        assert!(resolve("al1", &tok, "_chon/B.JPG").is_ok());
        assert!(resolve("al1", &tok, "_chon/con/C.JPG").is_ok());
        assert_eq!(resolve("al1", &tok, "_chon/.an/C.JPG").err(), Some(404));
        assert_eq!(resolve("al1", &tok, "_chon/con/../../Photo/Raw/A.CR3").err(), Some(400));
        assert_eq!(resolve("al1", &tok, "_giao/B.JPG").err(), Some(404));
        assert!(valid_mount("_chon") && !valid_mount("a/b") && !valid_mount(""));
        let _ = std::fs::remove_dir_all(dir);
    }
}
