//! Xử lý file ảnh/video trên máy — KHÔNG phụ thuộc Tauri (chỉ dùng std) để chạy
//! kiểm thử được ở bất kỳ máy nào: `npm run test:desktop-media` (rustc --test).
//!
//! Gồm:
//!  - Phân loại file theo đuôi (ảnh JPG, RAW, video, file đi kèm .xmp).
//!  - Đọc ngày chụp / hướng xoay / hãng / đời máy từ EXIF (JPEG, RAW dạng TIFF,
//!    Canon CR3, Fujifilm RAF) — tự đọc, không thư viện ngoài.
//!  - Tìm ảnh JPEG lớn nhất NHÚNG trong file RAW (xuất JPG từ RAW không giải mã).
//!  - Chép file có KIỂM TRA LẠI (băm bản gốc khi đọc, đọc lại bản chép rồi so).
//!  - Duyệt thư mục (đệ quy, bỏ thư mục hệ thống).

use std::collections::hash_map::DefaultHasher;
use std::fs::{self, File};
use std::hash::Hasher;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

// ─── Phân loại file ──────────────────────────────────────────────────────────

pub const RAW_EXTS: &[&str] = &[
    "3fr", "arw", "cr2", "cr3", "crw", "dcr", "dng", "erf", "fff", "gpr", "iiq", "kdc", "mef", "mos", "mrw",
    "nef", "nrw", "orf", "pef", "raf", "raw", "rw2", "rwl", "sr2", "srf", "srw", "x3f",
];
pub const PHOTO_EXTS: &[&str] = &["jpg", "jpeg", "heic", "heif", "hif", "png", "tif", "tiff", "webp"];
pub const VIDEO_EXTS: &[&str] = &["mp4", "mov", "mts", "m2ts", "avi", "mxf", "mkv", "m4v", "3gp", "insv"];
pub const SIDECAR_EXTS: &[&str] = &["xmp"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Photo,
    Raw,
    Video,
    Sidecar,
    Other,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Photo => "photo",
            Kind::Raw => "raw",
            Kind::Video => "video",
            Kind::Sidecar => "sidecar",
            Kind::Other => "other",
        }
    }
}

pub fn ext_lower(path: &str) -> String {
    Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

pub fn kind_of(name: &str) -> Kind {
    let e = ext_lower(name);
    let e = e.as_str();
    if RAW_EXTS.contains(&e) {
        Kind::Raw
    } else if PHOTO_EXTS.contains(&e) {
        Kind::Photo
    } else if VIDEO_EXTS.contains(&e) {
        Kind::Video
    } else if SIDECAR_EXTS.contains(&e) {
        Kind::Sidecar
    } else {
        Kind::Other
    }
}

/// File media được phép ĐỌC / CHÉP bởi các công cụ ảnh. Không bao giờ có file
/// chạy được (.exe, .bat…) — chốt chặn khi webview bị lợi dụng.
pub fn is_media(name: &str) -> bool {
    kind_of(name) != Kind::Other
}

// ─── Đọc vùng byte của file ──────────────────────────────────────────────────

/// Đọc file theo vùng, giữ sẵn phần đầu (đa số EXIF nằm ở đây) để khỏi seek
/// nhiều lần trên thẻ nhớ chậm.
struct Src {
    f: File,
    head: Vec<u8>,
    len: u64,
}

impl Src {
    fn open(path: &Path, head_len: usize) -> std::io::Result<Src> {
        let mut f = File::open(path)?;
        let len = f.metadata()?.len();
        let mut head = vec![0u8; head_len.min(len as usize)];
        f.read_exact(&mut head)?;
        Ok(Src { f, head, len })
    }
    fn get(&mut self, off: u64, n: usize) -> Option<Vec<u8>> {
        let end = off.checked_add(n as u64)?;
        if end > self.len {
            return None;
        }
        if end as usize <= self.head.len() {
            return Some(self.head[off as usize..end as usize].to_vec());
        }
        let mut buf = vec![0u8; n];
        self.f.seek(SeekFrom::Start(off)).ok()?;
        self.f.read_exact(&mut buf).ok()?;
        Some(buf)
    }
}

// ─── EXIF ────────────────────────────────────────────────────────────────────

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Meta {
    /// "YYYY-MM-DD HH:MM:SS" (giờ của máy ảnh, không múi giờ).
    pub taken: Option<String>,
    pub orientation: u16,
    pub make: Option<String>,
    pub model: Option<String>,
}

impl Meta {
    fn merge(&mut self, o: Meta) {
        if self.taken.is_none() {
            self.taken = o.taken;
        }
        if self.orientation == 0 {
            self.orientation = o.orientation;
        }
        if self.make.is_none() {
            self.make = o.make;
        }
        if self.model.is_none() {
            self.model = o.model;
        }
    }
}

fn u16_at(b: &[u8], le: bool) -> u16 {
    if le {
        u16::from_le_bytes([b[0], b[1]])
    } else {
        u16::from_be_bytes([b[0], b[1]])
    }
}
fn u32_at(b: &[u8], le: bool) -> u32 {
    if le {
        u32::from_le_bytes([b[0], b[1], b[2], b[3]])
    } else {
        u32::from_be_bytes([b[0], b[1], b[2], b[3]])
    }
}

/// "2026:12:06 09:30:00" → "2026-12-06 09:30:00". Rỗng / số 0 (máy chưa cài
/// giờ) → None.
fn norm_exif_date(s: &str) -> Option<String> {
    let s = s.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    let b = s.as_bytes();
    if b.len() < 10 || !b[..4].iter().all(|c| c.is_ascii_digit()) || !b[5..7].iter().all(|c| c.is_ascii_digit()) || !b[8..10].iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let y: u32 = s[..4].parse().ok()?;
    let m: u32 = s[5..7].parse().ok()?;
    let d: u32 = s[8..10].parse().ok()?;
    if !(1990..=2100).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let time = if b.len() >= 19 { s[11..19].to_string() } else { "00:00:00".to_string() };
    Some(format!("{:04}-{:02}-{:02} {}", y, m, d, time))
}

/// Đọc khối TIFF bắt đầu ở `base` (IFD0 + Exif IFD). Chấp nhận mọi "số ma
/// thuật" sau II/MM (RW2 = 0x55, ORF = 0x4F52…).
fn parse_tiff(src: &mut Src, base: u64) -> Option<Meta> {
    let h = src.get(base, 8)?;
    let le = match &h[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let ifd0 = u32_at(&h[4..], le) as u64;
    let mut meta = Meta::default();
    let mut exif_ifd: Option<u64> = None;
    let mut date_time: Option<String> = None;
    for (ifd, is_exif) in [(Some(ifd0), false), (None, true)] {
        let off = if is_exif { exif_ifd } else { ifd };
        let Some(off) = off else { continue };
        let cnt_b = src.get(base + off, 2)?;
        let cnt = u16_at(&cnt_b, le) as usize;
        if cnt == 0 || cnt > 1000 {
            continue;
        }
        let ents = src.get(base + off + 2, cnt * 12)?;
        for i in 0..cnt {
            let e = &ents[i * 12..i * 12 + 12];
            let tag = u16_at(&e[0..], le);
            let typ = u16_at(&e[2..], le);
            let count = u32_at(&e[4..], le) as usize;
            let val = &e[8..12];
            let ascii = |src: &mut Src| -> Option<String> {
                if typ != 2 || count == 0 || count > 256 {
                    return None;
                }
                let bytes = if count <= 4 { val[..count].to_vec() } else { src.get(base + u32_at(val, le) as u64, count)? };
                let s = String::from_utf8_lossy(&bytes).trim_matches(|c: char| c == '\0' || c.is_whitespace()).to_string();
                if s.is_empty() { None } else { Some(s) }
            };
            match tag {
                0x010F => meta.make = ascii(src),
                0x0110 => meta.model = ascii(src),
                0x0112 if typ == 3 => meta.orientation = u16_at(val, le),
                0x0132 => date_time = ascii(src).and_then(|s| norm_exif_date(&s)),
                0x8769 => exif_ifd = Some(u32_at(val, le) as u64),
                0x9003 | 0x9004 if meta.taken.is_none() => meta.taken = ascii(src).and_then(|s| norm_exif_date(&s)),
                _ => {}
            }
        }
    }
    if meta.taken.is_none() {
        meta.taken = date_time;
    }
    Some(meta)
}

/// EXIF trong một JPEG bắt đầu ở `at` (APP1 "Exif\0\0").
fn parse_jpeg_exif(src: &mut Src, at: u64) -> Option<Meta> {
    let mut p = at + 2;
    for _ in 0..32 {
        let m = src.get(p, 4)?;
        if m[0] != 0xFF {
            return None;
        }
        let marker = m[1];
        if marker == 0xDA || marker == 0xD9 {
            return None;
        }
        let len = u16::from_be_bytes([m[2], m[3]]) as u64;
        if marker == 0xE1 && len >= 14 {
            let id = src.get(p + 4, 6)?;
            if &id == b"Exif\0\0" {
                return parse_tiff(src, p + 10);
            }
        }
        p += 2 + len;
    }
    None
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// Đọc thông tin chụp của một file ảnh / RAW. Video và file không đọc được →
/// Meta rỗng (nơi gọi dùng ngày sửa file thay thế).
pub fn read_meta(path: &Path) -> Meta {
    let k = kind_of(&path.to_string_lossy());
    if k != Kind::Photo && k != Kind::Raw {
        return Meta::default();
    }
    let Ok(mut src) = Src::open(path, 128 * 1024) else { return Meta::default() };
    let head = src.head.clone();
    if head.len() < 16 {
        return Meta::default();
    }
    // JPEG
    if head[0] == 0xFF && head[1] == 0xD8 {
        return parse_jpeg_exif(&mut src, 0).unwrap_or_default();
    }
    // Fujifilm RAF: phần đầu ghi vị trí ảnh JPEG nhúng, EXIF nằm trong JPEG đó.
    if head.starts_with(b"FUJIFILMCCD-RAW") && head.len() >= 92 {
        let off = u32::from_be_bytes([head[84], head[85], head[86], head[87]]) as u64;
        return parse_jpeg_exif(&mut src, off).unwrap_or_default();
    }
    // Canon CR3 (ISO BMFF): khối CMT1 = IFD0 (hãng, đời, hướng), CMT2 = Exif IFD.
    if &head[4..8] == b"ftyp" {
        let mut meta = Meta::default();
        for tag in [b"CMT1", b"CMT2"] {
            if let Some(pos) = find_bytes(&head, tag) {
                if let Some(m) = parse_tiff(&mut src, pos as u64 + 4) {
                    meta.merge(m);
                }
            }
        }
        return meta;
    }
    // RAW dạng TIFF (NEF, ARW, CR2, DNG, ORF, RW2, PEF…).
    if &head[..2] == b"II" || &head[..2] == b"MM" {
        return parse_tiff(&mut src, 0).unwrap_or_default();
    }
    Meta::default()
}

// ─── JPEG nhúng trong RAW ────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JpegSpan {
    pub start: usize,
    pub end: usize,
    pub width: u16,
    pub height: u16,
}

/// Một JPEG hợp lệ (baseline/progressive) bắt đầu ở `s`? Trả về vùng + kích
/// thước. JPEG lossless (SOF3 — dữ liệu cảm biến của CR2/DNG) bị loại: đó không
/// phải ảnh xem được.
pub fn parse_jpeg_at(d: &[u8], s: usize) -> Option<JpegSpan> {
    if d.len() < s + 4 || d[s] != 0xFF || d[s + 1] != 0xD8 {
        return None;
    }
    let mut j = s + 2;
    let mut dims: Option<(u16, u16)> = None;
    loop {
        // Bỏ các byte FF đệm.
        if j + 1 >= d.len() || d[j] != 0xFF {
            return None;
        }
        while j + 1 < d.len() && d[j + 1] == 0xFF {
            j += 1;
        }
        if j + 1 >= d.len() {
            return None;
        }
        let m = d[j + 1];
        match m {
            0xD8 | 0x00 => return None,
            0xD9 => {
                let (w, h) = dims?;
                return Some(JpegSpan { start: s, end: j + 2, width: w, height: h });
            }
            0x01 | 0xD0..=0xD7 => {
                j += 2;
                continue;
            }
            _ => {}
        }
        if j + 4 > d.len() {
            return None;
        }
        let len = u16::from_be_bytes([d[j + 2], d[j + 3]]) as usize;
        if len < 2 || j + 2 + len > d.len() {
            return None;
        }
        match m {
            0xC0..=0xC2 => {
                if len < 8 {
                    return None;
                }
                let h = u16::from_be_bytes([d[j + 5], d[j + 6]]);
                let w = u16::from_be_bytes([d[j + 7], d[j + 8]]);
                if w == 0 || h == 0 {
                    return None;
                }
                dims = Some((w, h));
            }
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF => return None,
            _ => {}
        }
        j += 2 + len;
        if m == 0xDA {
            // Dữ liệu ảnh: chạy tới marker thật kế tiếp (FF 00 = byte FF; FF D0-D7 = RST).
            dims?;
            loop {
                if j + 1 >= d.len() {
                    return None;
                }
                if d[j] == 0xFF {
                    let n = d[j + 1];
                    if n == 0x00 || (0xD0..=0xD7).contains(&n) || n == 0xFF {
                        j += if n == 0xFF { 1 } else { 2 };
                        continue;
                    }
                    break; // EOI hoặc marker (ảnh progressive có nhiều SOS)
                }
                j += 1;
            }
        }
    }
}

/// Mọi JPEG xem được nằm trong khối byte (bỏ qua JPEG lồng trong JPEG đã thấy).
pub fn find_jpegs(d: &[u8]) -> Vec<JpegSpan> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 3 < d.len() {
        if d[i] == 0xFF && d[i + 1] == 0xD8 && d[i + 2] == 0xFF {
            if let Some(sp) = parse_jpeg_at(d, i) {
                out.push(sp);
                i = sp.end;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// JPEG nhúng lớn nhất (theo số điểm ảnh).
pub fn best_jpeg(d: &[u8]) -> Option<JpegSpan> {
    find_jpegs(d)
        .into_iter()
        .max_by_key(|s| (s.width as u64 * s.height as u64, (s.end - s.start) as u64))
}

/// JPEG đã có khối EXIF (APP1 "Exif") chưa.
pub fn jpeg_has_exif(j: &[u8]) -> bool {
    let mut p = 2;
    while p + 10 <= j.len() && j[p] == 0xFF {
        let m = j[p + 1];
        if m == 0xDA || m == 0xD9 {
            return false;
        }
        let len = u16::from_be_bytes([j[p + 2], j[p + 3]]) as usize;
        if m == 0xE1 && &j[p + 4..p + 10] == b"Exif\0\0" {
            return true;
        }
        p += 2 + len;
    }
    false
}

/// Dựng khối APP1 EXIF tối thiểu (hãng, đời máy, hướng xoay, ngày chụp) để JPEG
/// xuất ra vẫn xoay đúng và xếp đúng ngày chụp — ảnh nhúng trong NEF/ARW/CR2
/// thường KHÔNG có EXIF riêng, thông tin nằm ở file RAW.
pub fn build_exif_app1(meta: &Meta) -> Vec<u8> {
    fn ascii(s: &str) -> Vec<u8> {
        let mut v: Vec<u8> = s.bytes().filter(|b| b.is_ascii() && *b >= 0x20).take(63).collect();
        v.push(0);
        v
    }
    let make = meta.make.as_deref().map(ascii);
    let model = meta.model.as_deref().map(ascii);
    let taken = meta.taken.as_deref().map(|t| ascii(&t.replacen('-', ":", 2)));
    // (tag, type, count, payload)
    let mut ifd0: Vec<(u16, u16, u32, Vec<u8>)> = Vec::new();
    if let Some(v) = &make {
        ifd0.push((0x010F, 2, v.len() as u32, v.clone()));
    }
    if let Some(v) = &model {
        ifd0.push((0x0110, 2, v.len() as u32, v.clone()));
    }
    if meta.orientation >= 1 && meta.orientation <= 8 {
        ifd0.push((0x0112, 3, 1, meta.orientation.to_le_bytes().to_vec()));
    }
    let has_exif = taken.is_some();
    let n0 = ifd0.len() + usize::from(has_exif);
    let ifd0_size = 2 + n0 * 12 + 4;
    let exif_ifd_size = if has_exif { 2 + 12 + 4 } else { 0 };
    let mut data_off = 8 + ifd0_size + exif_ifd_size;
    let mut tiff: Vec<u8> = b"II*\0".to_vec();
    tiff.extend_from_slice(&8u32.to_le_bytes());
    let mut data: Vec<u8> = Vec::new();
    let entry = |out: &mut Vec<u8>, data: &mut Vec<u8>, data_off: &mut usize, tag: u16, typ: u16, count: u32, payload: &[u8]| {
        out.extend_from_slice(&tag.to_le_bytes());
        out.extend_from_slice(&typ.to_le_bytes());
        out.extend_from_slice(&count.to_le_bytes());
        if payload.len() <= 4 {
            let mut v = payload.to_vec();
            v.resize(4, 0);
            out.extend_from_slice(&v);
        } else {
            out.extend_from_slice(&(*data_off as u32).to_le_bytes());
            data.extend_from_slice(payload);
            *data_off += payload.len();
            if payload.len() % 2 == 1 {
                data.push(0);
                *data_off += 1;
            }
        }
    };
    tiff.extend_from_slice(&(n0 as u16).to_le_bytes());
    for (tag, typ, count, payload) in &ifd0 {
        entry(&mut tiff, &mut data, &mut data_off, *tag, *typ, *count, payload);
    }
    if has_exif {
        let exif_at = (8 + ifd0_size) as u32;
        entry(&mut tiff, &mut data, &mut data_off, 0x8769, 4, 1, &exif_at.to_le_bytes());
    }
    tiff.extend_from_slice(&0u32.to_le_bytes());
    if let Some(t) = &taken {
        tiff.extend_from_slice(&1u16.to_le_bytes());
        entry(&mut tiff, &mut data, &mut data_off, 0x9003, 2, t.len() as u32, t);
        tiff.extend_from_slice(&0u32.to_le_bytes());
    }
    tiff.extend_from_slice(&data);
    let mut app1 = vec![0xFF, 0xE1];
    app1.extend_from_slice(&((tiff.len() + 8) as u16).to_be_bytes());
    app1.extend_from_slice(b"Exif\0\0");
    app1.extend_from_slice(&tiff);
    app1
}

/// Chèn EXIF vào JPEG (ngay sau SOI) nếu JPEG chưa có.
pub fn with_exif(jpeg: &[u8], meta: &Meta) -> Vec<u8> {
    if jpeg_has_exif(jpeg) || (meta.orientation == 0 && meta.taken.is_none() && meta.make.is_none()) {
        return jpeg.to_vec();
    }
    let app1 = build_exif_app1(meta);
    let mut out = Vec::with_capacity(jpeg.len() + app1.len());
    out.extend_from_slice(&jpeg[..2]);
    out.extend_from_slice(&app1);
    out.extend_from_slice(&jpeg[2..]);
    out
}

#[derive(Debug)]
pub struct Extracted {
    pub bytes: Vec<u8>,
    pub width: u16,
    pub height: u16,
}

/// Lấy JPEG nhúng lớn nhất trong file RAW, kèm EXIF của RAW nếu JPEG thiếu.
pub fn extract_raw_jpeg(path: &Path) -> Result<Extracted, String> {
    let data = fs::read(path).map_err(|e| e.to_string())?;
    let sp = best_jpeg(&data).ok_or_else(|| "no_preview".to_string())?;
    let meta = read_meta(path);
    let bytes = with_exif(&data[sp.start..sp.end], &meta);
    Ok(Extracted { bytes, width: sp.width, height: sp.height })
}

// ─── Chép có kiểm tra ────────────────────────────────────────────────────────

const CHUNK: usize = 1024 * 1024;

/// Băm cả file (đọc theo khối cố định để hai lần băm luôn cùng cách).
pub fn hash_file(path: &Path) -> std::io::Result<u64> {
    let mut f = File::open(path)?;
    let mut h = DefaultHasher::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        let n = read_full(&mut f, &mut buf)?;
        if n == 0 {
            break;
        }
        h.write(&buf[..n]);
    }
    Ok(h.finish())
}

/// Đọc đầy khối (read() có thể trả thiếu dù chưa hết file).
fn read_full(f: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut got = 0;
    while got < buf.len() {
        let n = f.read(&mut buf[got..])?;
        if n == 0 {
            break;
        }
        got += n;
    }
    Ok(got)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CopyOutcome {
    /// Đã chép vào đường dẫn này.
    Copied(PathBuf),
    /// Đích đã có đúng file này (cùng nội dung) — không chép lại.
    Existed(PathBuf),
}

/// `IMG_1.jpg` → `IMG_1_1.jpg`, `IMG_1_2.jpg`…
pub fn numbered(name: &str, n: u32) -> String {
    match name.rfind('.') {
        Some(i) if i > 0 => format!("{}_{}{}", &name[..i], n, &name[i..]),
        _ => format!("{name}_{n}"),
    }
}

/// Chép `src` vào thư mục `dst_dir` với tên `name`:
///  - đích có file cùng tên + cùng nội dung → Existed (không chép lại);
///  - cùng tên khác nội dung → thêm _1, _2… (không bao giờ ghi đè);
///  - ghi ra .mstmp rồi đổi tên, giữ ngày sửa của file gốc;
///  - `verify`: đọc lại bản chép, so mã băm với bản gốc; lệch → xoá, báo lỗi.
///
/// `progress(bytes)` được gọi sau mỗi khối 1MB.
pub fn copy_verified(src: &Path, dst_dir: &Path, name: &str, verify: bool, progress: &mut dyn FnMut(u64)) -> Result<CopyOutcome, String> {
    let src_meta = fs::metadata(src).map_err(|e| e.to_string())?;
    let size = src_meta.len();
    fs::create_dir_all(dst_dir).map_err(|e| e.to_string())?;
    let mut src_hash: Option<u64> = None;
    let mut target = dst_dir.join(name);
    let mut n = 0;
    while target.exists() {
        if fs::metadata(&target).map(|m| m.len()).unwrap_or(u64::MAX) == size {
            let sh = match src_hash {
                Some(h) => h,
                None => {
                    let h = hash_file(src).map_err(|e| e.to_string())?;
                    src_hash = Some(h);
                    h
                }
            };
            if hash_file(&target).map_err(|e| e.to_string())? == sh {
                progress(size);
                return Ok(CopyOutcome::Existed(target));
            }
        }
        n += 1;
        if n > 999 {
            return Err("too_many_duplicates".to_string());
        }
        target = dst_dir.join(numbered(name, n));
    }
    let tmp = target.with_file_name(format!(".{}.mstmp", target.file_name().and_then(|s| s.to_str()).unwrap_or("file")));
    let res = (|| -> Result<u64, String> {
        let mut fi = File::open(src).map_err(|e| e.to_string())?;
        let mut fo = File::create(&tmp).map_err(|e| e.to_string())?;
        let mut h = DefaultHasher::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        loop {
            let k = read_full(&mut fi, &mut buf).map_err(|e| e.to_string())?;
            if k == 0 {
                break;
            }
            h.write(&buf[..k]);
            fo.write_all(&buf[..k]).map_err(|e| e.to_string())?;
            done += k as u64;
            progress(done);
        }
        fo.sync_all().map_err(|e| e.to_string())?;
        if let Ok(mt) = src_meta.modified() {
            let _ = fo.set_modified(mt);
        }
        if done != size {
            return Err("size_mismatch".to_string());
        }
        Ok(h.finish())
    })();
    let copied_hash = match res {
        Ok(h) => h,
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
    };
    if let Err(e) = fs::rename(&tmp, &target) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    if verify {
        let back = hash_file(&target).map_err(|e| e.to_string())?;
        if back != copied_hash {
            let _ = fs::remove_file(&target);
            return Err("verify_failed".to_string());
        }
    }
    Ok(CopyOutcome::Copied(target))
}

// ─── Duyệt thư mục ───────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct FileInfo {
    pub path: PathBuf,
    /// Đường dẫn tương đối từ thư mục gốc, ngăn cách bằng "/".
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub mtime_ms: u64,
}

const SKIP_DIRS: &[&str] = &[
    "$recycle.bin", "system volume information", ".spotlight-v100", ".trashes", ".fseventsd", ".temporaryitems",
    "@eadir", "#recycle",
];

/// Liệt kê file media trong thư mục (đệ quy nếu `recursive`, sâu tối đa 12 tầng,
/// tối đa `max` file). Bỏ file/thư mục ẩn và thư mục hệ thống.
pub fn walk_media(root: &Path, recursive: bool, max: usize) -> Vec<FileInfo> {
    let mut out = Vec::new();
    let mut stack: Vec<(PathBuf, String, u32)> = vec![(root.to_path_buf(), String::new(), 0)];
    while let Some((dir, rel, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name.starts_with("~") {
                continue;
            }
            let Ok(md) = e.metadata() else { continue };
            let child_rel = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            if md.is_dir() {
                if recursive && depth < 12 && !SKIP_DIRS.contains(&name.to_lowercase().as_str()) {
                    stack.push((e.path(), child_rel, depth + 1));
                }
                continue;
            }
            if !is_media(&name) {
                continue;
            }
            let mtime_ms = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(FileInfo { path: e.path(), rel: child_rel, name, size: md.len(), mtime_ms });
            if out.len() >= max {
                return out;
            }
        }
    }
    out
}

// ─── Kiểm thử ────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    /// JPEG tối giản: SOI, APP0, SOF(marker), SOS, dữ liệu (có FF 00), EOI.
    fn fake_jpeg(sof: u8, w: u16, h: u16, body: &[u8]) -> Vec<u8> {
        let mut v = vec![0xFF, 0xD8];
        v.extend_from_slice(&[0xFF, 0xE0, 0x00, 0x10]);
        v.extend_from_slice(b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
        v.extend_from_slice(&[0xFF, sof, 0x00, 0x0B, 0x08]);
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
        v.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
        v.extend_from_slice(body);
        v.extend_from_slice(&[0xFF, 0xD9]);
        v
    }

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mstudo-media-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn phan_loai_duoi_file() {
        assert_eq!(kind_of("IMG_1.CR3"), Kind::Raw);
        assert_eq!(kind_of("a.nef"), Kind::Raw);
        assert_eq!(kind_of("a.JPG"), Kind::Photo);
        assert_eq!(kind_of("C0001.MP4"), Kind::Video);
        assert_eq!(kind_of("a.xmp"), Kind::Sidecar);
        assert_eq!(kind_of("virus.exe"), Kind::Other);
        assert!(!is_media("x.bat"));
    }

    #[test]
    fn doc_jpeg_va_kich_thuoc() {
        let j = fake_jpeg(0xC0, 6000, 4000, &[1, 2, 0xFF, 0x00, 3, 0xFF, 0xD3, 4]);
        let sp = parse_jpeg_at(&j, 0).unwrap();
        assert_eq!((sp.width, sp.height, sp.start, sp.end), (6000, 4000, 0, j.len()));
    }

    #[test]
    fn bo_jpeg_lossless_cua_cam_bien() {
        let lossless = fake_jpeg(0xC3, 6000, 4000, &[9, 9, 9]);
        assert!(parse_jpeg_at(&lossless, 0).is_none());
    }

    #[test]
    fn chon_jpeg_nhung_lon_nhat() {
        let mut raw = b"II*\0\x08\0\0\0junkjunk".to_vec();
        let small = fake_jpeg(0xC0, 160, 120, &[5, 5]);
        let big = fake_jpeg(0xC0, 6000, 4000, &[7, 0xFF, 0x00, 7]);
        let sensor = fake_jpeg(0xC3, 6024, 4024, &[1, 2, 3]);
        raw.extend_from_slice(&small);
        raw.extend_from_slice(b"\xFF\xD8\xFF\xFF garbage");
        let big_at = raw.len();
        raw.extend_from_slice(&big);
        raw.extend_from_slice(&sensor);
        let b = best_jpeg(&raw).unwrap();
        assert_eq!((b.width, b.height, b.start), (6000, 4000, big_at));
        assert_eq!(&raw[b.start..b.end], &big[..]);
    }

    #[test]
    fn exif_ghi_roi_doc_lai_duoc() {
        let meta = Meta {
            taken: Some("2026-12-06 09:30:15".into()),
            orientation: 6,
            make: Some("NIKON CORPORATION".into()),
            model: Some("NIKON Z 6_2".into()),
        };
        let j = with_exif(&fake_jpeg(0xC0, 100, 80, &[1]), &meta);
        assert!(jpeg_has_exif(&j));
        assert!(parse_jpeg_at(&j, 0).is_some(), "JPEG vẫn hợp lệ sau khi chèn EXIF");
        let d = tmpdir("exif");
        let p = d.join("a.jpg");
        fs::write(&p, &j).unwrap();
        assert_eq!(read_meta(&p), meta);
        // Đã có EXIF → không chèn thêm.
        assert_eq!(with_exif(&j, &Meta { orientation: 1, ..Default::default() }), j);
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn doc_ngay_chup_tu_raw_dang_tiff() {
        // TIFF big-endian, magic lạ (giống ORF/RW2), IFD0 có Orientation + ExifIFD.
        let mut t = b"MM\x00\x55".to_vec();
        t.extend_from_slice(&8u32.to_be_bytes());
        t.extend_from_slice(&2u16.to_be_bytes());
        t.extend_from_slice(&[0x01, 0x12, 0x00, 0x03, 0, 0, 0, 1, 0x00, 0x08, 0, 0]);
        let exif_at = 8 + 2 + 24 + 4;
        t.extend_from_slice(&[0x87, 0x69, 0x00, 0x04, 0, 0, 0, 1]);
        t.extend_from_slice(&(exif_at as u32).to_be_bytes());
        t.extend_from_slice(&0u32.to_be_bytes());
        t.extend_from_slice(&1u16.to_be_bytes());
        let date_at = exif_at + 2 + 12 + 4;
        t.extend_from_slice(&[0x90, 0x03, 0x00, 0x02, 0, 0, 0, 20]);
        t.extend_from_slice(&(date_at as u32).to_be_bytes());
        t.extend_from_slice(&0u32.to_be_bytes());
        t.extend_from_slice(b"2025:01:31 23:59:58\0");
        let d = tmpdir("tiff");
        let p = d.join("a.orf");
        fs::write(&p, &t).unwrap();
        let m = read_meta(&p);
        assert_eq!(m.taken.as_deref(), Some("2025-01-31 23:59:58"));
        assert_eq!(m.orientation, 8);
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn ngay_exif_rong_bi_bo() {
        assert_eq!(norm_exif_date("0000:00:00 00:00:00"), None);
        assert_eq!(norm_exif_date("    "), None);
        assert_eq!(norm_exif_date("2026:12:06"), Some("2026-12-06 00:00:00".into()));
    }

    #[test]
    fn chep_co_kiem_tra_va_khong_ghi_de() {
        let d = tmpdir("copy");
        let src_a = d.join("src_a.jpg");
        let src_b = d.join("src_b.jpg");
        fs::write(&src_a, vec![1u8; 3 * CHUNK + 17]).unwrap();
        fs::write(&src_b, vec![2u8; 3 * CHUNK + 17]).unwrap();
        let out = d.join("out");
        let mut last = 0u64;
        let r1 = copy_verified(&src_a, &out, "IMG.jpg", true, &mut |b| last = b).unwrap();
        assert_eq!(r1, CopyOutcome::Copied(out.join("IMG.jpg")));
        assert_eq!(last, 3 * CHUNK as u64 + 17);
        // Chép lại đúng file đó → nhận ra đã có.
        let r2 = copy_verified(&src_a, &out, "IMG.jpg", true, &mut |_| {}).unwrap();
        assert_eq!(r2, CopyOutcome::Existed(out.join("IMG.jpg")));
        // Cùng tên, cùng cỡ, khác nội dung → IMG_1.jpg.
        let r3 = copy_verified(&src_b, &out, "IMG.jpg", true, &mut |_| {}).unwrap();
        assert_eq!(r3, CopyOutcome::Copied(out.join("IMG_1.jpg")));
        assert_eq!(fs::read(out.join("IMG_1.jpg")).unwrap(), fs::read(&src_b).unwrap());
        // Không để lại file tạm.
        let names: Vec<String> = fs::read_dir(&out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
        assert!(names.iter().all(|n| !n.ends_with(".mstmp")), "{names:?}");
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn duyet_thu_muc_chi_lay_media() {
        let d = tmpdir("walk");
        fs::create_dir_all(d.join("DCIM/100CANON")).unwrap();
        fs::create_dir_all(d.join("System Volume Information")).unwrap();
        fs::write(d.join("DCIM/100CANON/IMG_1.CR3"), b"x").unwrap();
        fs::write(d.join("DCIM/100CANON/IMG_1.JPG"), b"x").unwrap();
        fs::write(d.join("DCIM/100CANON/.hidden.jpg"), b"x").unwrap();
        fs::write(d.join("System Volume Information/a.jpg"), b"x").unwrap();
        fs::write(d.join("autorun.exe"), b"x").unwrap();
        let mut rels: Vec<String> = walk_media(&d, true, 100).into_iter().map(|f| f.rel).collect();
        rels.sort();
        assert_eq!(rels, vec!["DCIM/100CANON/IMG_1.CR3", "DCIM/100CANON/IMG_1.JPG"]);
        assert!(walk_media(&d, false, 100).is_empty());
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn danh_so_trung_ten() {
        assert_eq!(numbered("IMG_1.JPG", 2), "IMG_1_2.JPG");
        assert_eq!(numbered("noext", 1), "noext_1");
    }
}
