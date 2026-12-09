//! Quản lý Google Drive của studio ngay trong app (trang "Google Drive").
//!
//! Token do máy chủ mstudo cấp, scope **drive.file**: app chỉ thấy / sửa được
//! thư mục và file do mstudo tạo (thư mục gốc MStudo, cây hợp đồng, file app tải
//! lên, thư mục tạo trong trang này). File studio tự tải lên bằng web Drive
//! KHÔNG hiện ở đây — đó là giới hạn của quyền, không phải lỗi.
//!
//! Mọi lệnh chỉ gọi www.googleapis.com/drive/v3 với ID đã kiểm tra, không nhận
//! URL tuỳ ý từ giao diện.

use serde::Serialize;
use std::time::Duration;

const API: &str = "https://www.googleapis.com/drive/v3/files";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";

/// ID file/thư mục Drive: chữ, số, '-' và '_' (chặn chèn đường dẫn / tham số).
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 200 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Tên file/thư mục hợp lệ trên Drive (bỏ ký tự điều khiển, tối đa 255 ký tự).
pub fn clean_name(name: &str) -> Option<String> {
    let n: String = name.chars().filter(|c| !c.is_control()).collect::<String>().trim().chars().take(255).collect();
    if n.is_empty() {
        None
    } else {
        Some(n)
    }
}

/// Chuỗi cho truy vấn `q` của Drive: thoát `\` và `'`.
fn q_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\'', "\\'")
}

fn client(secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(secs)).build().map_err(|e| e.to_string())
}

fn token_ok(t: &str) -> Result<(), String> {
    if t.is_empty() || t.len() > 4096 || t.chars().any(|c| c.is_control() || c == ' ') {
        return Err("bad_token".into());
    }
    Ok(())
}

async fn json_or_err(resp: reqwest::Response) -> Result<serde_json::Value, String> {
    let status = resp.status().as_u16();
    let txt = resp.text().await.map_err(|e| e.to_string())?;
    if !(200..300).contains(&status) {
        // Lỗi Drive trả JSON {error:{message}} — chuyển lý do ngắn gọn ra giao diện.
        let msg = serde_json::from_str::<serde_json::Value>(&txt)
            .ok()
            .and_then(|v| v["error"]["message"].as_str().map(|s| s.to_string()))
            .unwrap_or_default();
        return Err(format!("drive {status}{}", if msg.is_empty() { String::new() } else { format!(": {msg}") }));
    }
    if txt.trim().is_empty() {
        return Ok(serde_json::Value::Null);
    }
    serde_json::from_str(&txt).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone, Debug)]
pub struct DriveItem {
    pub id: String,
    pub name: String,
    pub folder: bool,
    pub mime: String,
    pub size: u64,
    pub modified: String,
    pub thumb: String,
    pub link: String,
}

fn item_of(v: &serde_json::Value) -> Option<DriveItem> {
    let s = |k: &str| v[k].as_str().unwrap_or("").to_string();
    let id = s("id");
    if id.is_empty() {
        return None;
    }
    let mime = s("mimeType");
    Some(DriveItem {
        folder: mime == FOLDER_MIME,
        id,
        name: s("name"),
        size: v["size"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0),
        modified: s("modifiedTime"),
        thumb: s("thumbnailLink"),
        link: s("webViewLink"),
        mime,
    })
}

#[derive(Serialize)]
pub struct DriveList {
    pub items: Vec<DriveItem>,
    pub next: Option<String>,
}

/// Nội dung một thư mục (thư mục trước, rồi theo tên). `page` = trang kế tiếp.
pub async fn list(token: &str, folder: &str, page: Option<String>) -> Result<DriveList, String> {
    token_ok(token)?;
    if !valid_id(folder) {
        return Err("bad_id".into());
    }
    let q = format!("'{}' in parents and trashed = false", q_escape(folder));
    let mut query: Vec<(&str, String)> = vec![
        ("q", q),
        ("orderBy", "folder,name_natural".into()),
        ("pageSize", "300".into()),
        ("fields", "nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink,webViewLink)".into()),
        ("supportsAllDrives", "true".into()),
        ("includeItemsFromAllDrives", "true".into()),
    ];
    if let Some(p) = page.filter(|p| !p.is_empty() && p.len() < 2048 && !p.chars().any(|c| c.is_control())) {
        query.push(("pageToken", p));
    }
    let v = json_or_err(client(60)?.get(API).bearer_auth(token).query(&query).send().await.map_err(|e| e.to_string())?).await?;
    let items = v["files"].as_array().map(|a| a.iter().filter_map(item_of).collect()).unwrap_or_default();
    Ok(DriveList { items, next: v["nextPageToken"].as_str().map(|s| s.to_string()) })
}

#[derive(Serialize)]
pub struct DriveMeta {
    pub id: String,
    pub name: String,
    pub parents: Vec<String>,
    pub folder: bool,
}

/// Tên + thư mục cha của một mục (dựng đường dẫn "Drive › MStudo › …").
pub async fn meta(token: &str, id: &str) -> Result<DriveMeta, String> {
    token_ok(token)?;
    if !valid_id(id) {
        return Err("bad_id".into());
    }
    let v = json_or_err(
        client(30)?
            .get(format!("{API}/{id}"))
            .bearer_auth(token)
            .query(&[("fields", "id,name,parents,mimeType"), ("supportsAllDrives", "true")])
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    Ok(DriveMeta {
        id: v["id"].as_str().unwrap_or(id).to_string(),
        name: v["name"].as_str().unwrap_or("").to_string(),
        parents: v["parents"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect()).unwrap_or_default(),
        folder: v["mimeType"].as_str() == Some(FOLDER_MIME),
    })
}

/// Thư mục con tên `name` trong `parent` (đã có thì dùng lại — không tạo trùng).
pub async fn mkdir(token: &str, parent: &str, name: &str) -> Result<String, String> {
    token_ok(token)?;
    if !valid_id(parent) {
        return Err("bad_id".into());
    }
    let name = clean_name(name).ok_or("bad_name")?;
    let c = client(30)?;
    let q = format!(
        "'{}' in parents and name = '{}' and mimeType = '{FOLDER_MIME}' and trashed = false",
        q_escape(parent),
        q_escape(&name)
    );
    let found = json_or_err(
        c.get(API)
            .bearer_auth(token)
            .query(&[("q", q.as_str()), ("fields", "files(id)"), ("pageSize", "1"), ("supportsAllDrives", "true"), ("includeItemsFromAllDrives", "true")])
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    if let Some(id) = found["files"][0]["id"].as_str() {
        return Ok(id.to_string());
    }
    let v = json_or_err(
        c.post(API)
            .bearer_auth(token)
            .query(&[("fields", "id"), ("supportsAllDrives", "true")])
            .json(&serde_json::json!({ "name": name, "mimeType": FOLDER_MIME, "parents": [parent] }))
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await?;
    v["id"].as_str().map(|s| s.to_string()).ok_or_else(|| "mkdir_no_id".into())
}

/// Đổi tên một file / thư mục.
pub async fn rename(token: &str, id: &str, name: &str) -> Result<(), String> {
    token_ok(token)?;
    if !valid_id(id) {
        return Err("bad_id".into());
    }
    let name = clean_name(name).ok_or("bad_name")?;
    json_or_err(
        client(30)?
            .patch(format!("{API}/{id}"))
            .bearer_auth(token)
            .query(&[("supportsAllDrives", "true")])
            .json(&serde_json::json!({ "name": name }))
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await
    .map(|_| ())
}

/// Chuyển `id` từ thư mục `from` sang thư mục `to`.
pub async fn move_to(token: &str, id: &str, from: &str, to: &str) -> Result<(), String> {
    token_ok(token)?;
    if !valid_id(id) || !valid_id(from) || !valid_id(to) {
        return Err("bad_id".into());
    }
    json_or_err(
        client(30)?
            .patch(format!("{API}/{id}"))
            .bearer_auth(token)
            .query(&[("addParents", to), ("removeParents", from), ("supportsAllDrives", "true")])
            .json(&serde_json::json!({}))
            .send()
            .await
            .map_err(|e| e.to_string())?,
    )
    .await
    .map(|_| ())
}

/// Tải một file Drive về `dest`: ghi vào file tạm `<dest>.mstudo-part` rồi đổi
/// tên. **Tiếp tục được**: file tạm còn từ lần trước (rớt mạng, tắt máy) thì xin
/// Google phần còn lại (`Range: bytes=<đã có>-`) và ghi nối; rớt mạng giữa chừng
/// thì chờ rồi xin tiếp (≈ 2 phút), quá thì báo lỗi nhưng GIỮ file tạm cho lần sau.
/// `progress(byte đã có)`.
pub async fn download(token: &str, id: &str, dest: &std::path::Path, mut progress: impl FnMut(u64)) -> Result<u64, String> {
    use std::io::Write;
    token_ok(token)?;
    if !valid_id(id) {
        return Err("bad_id".into());
    }
    let tmp = part_path(dest);
    let c = client(3600)?;
    let mut fails = 0u32;
    loop {
        let have = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
        let mut req = c.get(format!("{API}/{id}")).bearer_auth(token).query(&[("alt", "media"), ("supportsAllDrives", "true")]);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let attempt: Result<u64, String> = async {
            let mut resp = req.send().await.map_err(|e| format!("network: {e}"))?;
            let status = resp.status().as_u16();
            // 416: đã có đủ (lần trước tải xong nhưng chưa kịp đổi tên).
            if status == 416 && have > 0 {
                return Ok(have);
            }
            if !resp.status().is_success() {
                return Err(format!("drive {status}"));
            }
            // 206 = Google gửi phần còn lại → ghi nối; 200 = gửi cả file → ghi lại từ đầu.
            let append = status == 206 && have > 0;
            let mut f = std::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .append(append)
                .truncate(!append)
                .open(&tmp)
                .map_err(|e| e.to_string())?;
            let mut got = if append { have } else { 0 };
            progress(got);
            while let Some(chunk) = resp.chunk().await.map_err(|e| format!("network: {e}"))? {
                f.write_all(&chunk).map_err(|e| e.to_string())?;
                got += chunk.len() as u64;
                progress(got);
            }
            f.flush().map_err(|e| e.to_string())?;
            Ok(got)
        }
        .await;
        match attempt {
            Ok(got) => {
                std::fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
                return Ok(got);
            }
            Err(e) if e.starts_with("network") && fails < 6 => {
                fails += 1;
                let wait = Duration::from_secs(5 * fails as u64);
                let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(wait)).await;
            }
            Err(e) => return Err(e), // file tạm giữ lại — lần tải sau nối tiếp
        }
    }
}

/// File tạm của một lượt tải về (cùng thư mục, thêm đuôi `.mstudo-part`).
pub fn part_path(dest: &std::path::Path) -> std::path::PathBuf {
    let mut s = dest.as_os_str().to_owned();
    s.push(".mstudo-part");
    std::path::PathBuf::from(s)
}

/// Tên file trên máy chưa trùng: "a.jpg" → "a (1).jpg", "a (2).jpg"…
pub fn free_name(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let safe: String = name
        .chars()
        .map(|c| if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    let safe = safe.trim().trim_end_matches('.').to_string();
    let safe = if safe.is_empty() { "file".to_string() } else { safe };
    let first = dir.join(&safe);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match safe.rfind('.') {
        Some(i) if i > 0 => (&safe[..i], &safe[i..]),
        _ => (safe.as_str(), ""),
    };
    (1..10_000).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_names_and_free_names() {
        assert!(valid_id("1AbC-_x9"));
        assert!(!valid_id("a/b") && !valid_id("") && !valid_id("a b") && !valid_id("x?y=1"));
        assert_eq!(clean_name("  Ảnh cưới\n "), Some("Ảnh cưới".into()));
        assert_eq!(clean_name(" \t "), None);
        assert_eq!(q_escape("O'Neil \\ x"), "O\\'Neil \\\\ x");
        let d = std::env::temp_dir().join(format!("mstudo-free-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(free_name(&d, "a.jpg"), d.join("a.jpg"));
        std::fs::write(d.join("a.jpg"), b"x").unwrap();
        std::fs::write(d.join("a (1).jpg"), b"x").unwrap();
        assert_eq!(free_name(&d, "a.jpg"), d.join("a (2).jpg"));
        assert_eq!(free_name(&d, "x:y?.txt"), d.join("x_y_.txt"));
        assert_eq!(free_name(&d, "..."), d.join("file"));
        std::fs::remove_dir_all(&d).unwrap();
    }
}

// ─── Phiên tải lên resumable lưu lại (tiếp tục sau rớt mạng / tắt máy) ────────
//
// File lớn (> 8MB) tải theo phiên resumable của Google. URL phiên được lưu ra
// `upload-sessions.json` (thư mục dữ liệu app) theo khoá = đường dẫn + cỡ + giờ
// sửa + thư mục đích + tên. Lần sau tải lại đúng file đó (vòng đồng bộ kế tiếp,
// hoặc sau khi mở lại máy) thì hỏi Google đã nhận tới byte nào rồi gửi tiếp —
// không làm lại từ đầu. Google giữ phiên ~1 tuần; app bỏ phiên quá 6 ngày.

use std::sync::{LazyLock, Mutex};

static SESS_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
const SESS_MAX_AGE_MS: u64 = 6 * 24 * 3600 * 1000;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Khoá phiên: file đổi (cỡ / giờ sửa) hoặc đổi đích → phiên mới.
pub fn session_key(path: &str, size: u64, mtime: u64, folder: &str, name: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(format!("{path}\u{0}{size}\u{0}{mtime}\u{0}{folder}\u{0}{name}").as_bytes());
    hex::encode(&h.finalize()[..16])
}

fn sess_read(file: &std::path::Path) -> serde_json::Map<String, serde_json::Value> {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn sess_write(file: &std::path::Path, m: &serde_json::Map<String, serde_json::Value>) {
    let tmp = file.with_extension("tmp");
    if std::fs::write(&tmp, serde_json::Value::Object(m.clone()).to_string()).is_ok() {
        let _ = std::fs::rename(&tmp, file);
    }
}

/// URL phiên đã lưu (còn hạn) của khoá này.
pub fn session_get(file: &std::path::Path, key: &str) -> Option<String> {
    let _g = SESS_LOCK.lock().unwrap();
    let m = sess_read(file);
    let v = m.get(key)?;
    let at = v["at"].as_u64().unwrap_or(0);
    if now_ms().saturating_sub(at) > SESS_MAX_AGE_MS {
        return None;
    }
    v["url"].as_str().map(|s| s.to_string())
}

/// Lưu (url = Some) hoặc xoá (None) phiên; tiện thể dọn phiên quá hạn.
pub fn session_set(file: &std::path::Path, key: &str, url: Option<&str>) {
    let _g = SESS_LOCK.lock().unwrap();
    let mut m = sess_read(file);
    let now = now_ms();
    m.retain(|_, v| now.saturating_sub(v["at"].as_u64().unwrap_or(0)) <= SESS_MAX_AGE_MS);
    match url {
        Some(u) => {
            m.insert(key.to_string(), serde_json::json!({ "url": u, "at": now }));
        }
        None => {
            m.remove(key);
        }
    }
    sess_write(file, &m);
}

/// Đọc header `Range: bytes=0-N` của phản hồi 308 → byte kế tiếp cần gửi.
pub fn next_offset(range: Option<&str>) -> u64 {
    range
        .and_then(|r| r.trim().strip_prefix("bytes="))
        .and_then(|r| r.split('-').nth(1))
        .and_then(|n| n.trim().parse::<u64>().ok())
        .map(|n| n + 1)
        .unwrap_or(0)
}

#[cfg(test)]
mod sess_tests {
    use super::*;

    #[test]
    fn sessions_and_offsets() {
        assert_eq!(next_offset(Some("bytes=0-8388607")), 8388608);
        assert_eq!(next_offset(None), 0);
        assert_eq!(next_offset(Some("garbage")), 0);
        let k1 = session_key("D:\\a.mp4", 100, 5, "F", "a.mp4");
        assert_eq!(k1, session_key("D:\\a.mp4", 100, 5, "F", "a.mp4"));
        assert_ne!(k1, session_key("D:\\a.mp4", 101, 5, "F", "a.mp4"));
        let f = std::env::temp_dir().join(format!("mstudo-sess-{}.json", std::process::id()));
        session_set(&f, &k1, Some("https://up/1"));
        assert_eq!(session_get(&f, &k1).as_deref(), Some("https://up/1"));
        session_set(&f, &k1, None);
        assert_eq!(session_get(&f, &k1), None);
        let _ = std::fs::remove_file(&f);
    }
}
