// Tối ưu Adobe (Lightroom Classic, Photoshop, Camera Raw) trên máy studio.
//
// Nguyên tắc:
//  - CHỈ đọc thông tin máy + đổi vài cài đặt Windows có đường lùi (chế độ điện,
//    GPU ưu tiên, kiểu khởi động dịch vụ Adobe). Không sửa file cài đặt của
//    Lightroom/Photoshop — Adobe ghi đè file đó khi thoát app, sửa ngoài dễ hỏng.
//  - Tắt tiến trình nền: CHỈ tên nằm trong danh sách cho phép bên dưới, và KHÔNG
//    BAO GIỜ tắt Lightroom / Photoshop / Bridge dù giao diện gửi tên gì lên.
//  - Việc cần quyền admin (dịch vụ) thì Windows hỏi UAC đúng lúc bấm.
//  - Mọi thay đổi trả về giá trị CŨ để giao diện lưu lại và khôi phục.

// Vài hàm chỉ dùng trên Windows (điện, GPU, dịch vụ) — vẫn biên dịch + test trên mọi máy.
#![cfg_attr(not(windows), allow(dead_code))]

use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::Emitter;

/// Tiến trình nền được phép tắt. (tên, nhóm) — nhóm "safe" bật sẵn, "more" để
/// studio tự bật (tắt Adobe Desktop Service / IPC Broker có thể làm Creative
/// Cloud hỏi đăng nhập lại; Lightroom vẫn chạy bình thường).
#[cfg(windows)]
pub const BG_PROCS: &[(&str, &str)] = &[
    ("CCXProcess", "safe"),
    ("CCLibrary", "safe"),
    ("CoreSync", "safe"),
    ("AdobeNotificationClient", "safe"),
    ("Creative Cloud UI Helper", "safe"),
    ("Creative Cloud", "more"),
    ("Adobe Desktop Service", "more"),
    ("AdobeIPCBroker", "more"),
    ("Adobe CEF Helper", "more"),
    ("AdobeCollabSync", "more"),
];
#[cfg(not(windows))]
pub const BG_PROCS: &[(&str, &str)] = &[
    ("CCXProcess", "safe"),
    ("CCLibrary", "safe"),
    ("Core Sync", "safe"),
    ("Creative Cloud UI Helper", "safe"),
    ("Creative Cloud", "more"),
    ("Adobe Desktop Service", "more"),
    ("AdobeIPCBroker", "more"),
    ("Adobe CEF Helper", "more"),
    ("Creative Cloud Helper", "more"),
];

/// Dịch vụ Windows của Adobe được phép đổi sang "chạy khi cần".
pub const SERVICES: &[&str] = &["AdobeUpdateService", "AGSService", "AGMService", "AdobeARMservice"];

const HIGH_PERF_GUID: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const GPU_KEY: &str = r"HKCU\Software\Microsoft\DirectX\UserGpuPreferences";

/// Không bao giờ tắt — kiểm tra theo chữ, không chỉ theo danh sách cho phép.
pub fn protected_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["lightroom", "photoshop", "bridge", "camera raw", "premiere", "after effects"].iter().any(|p| n.contains(p))
}

/// Tên có được phép tắt không (trong danh sách + không phải app chính).
pub fn killable(name: &str) -> bool {
    !protected_name(name) && BG_PROCS.iter().any(|(n, _)| n.eq_ignore_ascii_case(name))
}

pub fn valid_guid(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    parts.len() == 5
        && [8, 4, 4, 4, 12].iter().zip(&parts).all(|(n, p)| p.len() == *n && p.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Đọc GUID + tên trong ngoặc của `powercfg /getactivescheme` (tên tuỳ ngôn ngữ).
pub fn parse_active_scheme(out: &str) -> Option<(String, String)> {
    let line = out.lines().find(|l| l.contains('-') && l.contains('('))?;
    let guid = line.split_whitespace().find(|w| valid_guid(w))?.to_ascii_lowercase();
    let name = line.split_once('(').map(|(_, r)| r.trim_end().trim_end_matches(')').to_string()).unwrap_or_default();
    Some((guid, name))
}

/// Chuỗi trong `libraryToLoad20 = "C:\\Users\\a\\Lightroom Catalog.lrcat",` của
/// file .agprefs (Lua) → đường dẫn catalog.
pub fn parse_agprefs_catalog(text: &str) -> Option<String> {
    let at = text.find("libraryToLoad20")?;
    let rest = &text[at..];
    let q = rest.find('"')?;
    let mut out = String::new();
    let mut esc = false;
    for c in rest[q + 1..].chars() {
        if esc {
            out.push(c);
            esc = false;
        } else if c == '\\' {
            esc = true;
        } else if c == '"' {
            return if out.is_empty() { None } else { Some(out) };
        } else {
            out.push(c);
        }
    }
    None
}

// ─── Chạy lệnh ẩn cửa sổ ───────────────────────────────────────────────────

fn cmd(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

fn run(program: &str, args: &[&str]) -> Result<String, String> {
    let o = cmd(program).args(args).output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&o.stdout).to_string();
    if o.status.success() {
        Ok(text)
    } else {
        let err = String::from_utf8_lossy(&o.stderr).trim().to_string();
        Err(if err.is_empty() { text.trim().to_string() } else { err })
    }
}

#[cfg(windows)]
fn powershell(script: &str) -> Result<String, String> {
    run("powershell.exe", &["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
}

/// PowerShell nhận script mã hoá UTF-16LE base64 — tránh mọi rắc rối dấu nháy
/// khi lồng lệnh vào Start-Process -Verb RunAs.
#[cfg(windows)]
fn encoded(script: &str) -> String {
    use base64::Engine as _;
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// Chạy script với quyền admin (Windows hiện hộp thoại UAC). Huỷ UAC → lỗi.
#[cfg(windows)]
fn powershell_admin(script: &str) -> Result<(), String> {
    let outer = format!(
        "$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','{}'; exit $p.ExitCode",
        encoded(script)
    );
    powershell(&outer).map(|_| ()).map_err(|e| if e.is_empty() { "admin_cancelled".into() } else { e })
}

// ─── Tiến trình ────────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
pub struct Proc {
    pub pid: u32,
    pub name: String,
}

/// Tên tiến trình KHÔNG kèm .exe / đường dẫn.
pub fn processes() -> Vec<Proc> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(text) = run("tasklist", &["/FO", "CSV", "/NH"]) {
            for line in text.lines() {
                let cols: Vec<&str> = line.split("\",\"").map(|s| s.trim_matches('"')).collect();
                if cols.len() < 2 {
                    continue;
                }
                let name = cols[0].strip_suffix(".exe").or_else(|| cols[0].strip_suffix(".EXE")).unwrap_or(cols[0]);
                if let Ok(pid) = cols[1].parse() {
                    out.push(Proc { pid, name: name.to_string() });
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(text) = run("ps", &["-axo", "pid=,comm="]) {
            for line in text.lines() {
                let t = line.trim_start();
                let Some((pid, path)) = t.split_once(' ') else { continue };
                let name = path.trim().rsplit('/').next().unwrap_or("").to_string();
                if let Ok(pid) = pid.parse() {
                    out.push(Proc { pid, name });
                }
            }
        }
    }
    out
}

fn is_lightroom(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "lightroom" || n == "adobe lightroom classic"
}

fn kill_pid(pid: u32) -> bool {
    #[cfg(windows)]
    {
        // KHÔNG dùng /T (cả cây con): Lightroom mở từ Creative Cloud là con của nó.
        run("taskkill", &["/F", "/PID", &pid.to_string()]).is_ok()
    }
    #[cfg(not(windows))]
    {
        run("kill", &[&pid.to_string()]).is_ok()
    }
}

/// Tắt các tiến trình nền có tên trong `names` (lọc lại theo danh sách cho phép).
pub fn kill_background(names: &[String]) -> Vec<String> {
    let want: Vec<&String> = names.iter().filter(|n| killable(n)).collect();
    let mut killed = Vec::new();
    for p in processes() {
        if protected_name(&p.name) {
            continue;
        }
        if want.iter().any(|w| w.eq_ignore_ascii_case(&p.name)) && kill_pid(p.pid) && !killed.contains(&p.name) {
            killed.push(p.name.clone());
        }
    }
    killed
}

/// Đặt ưu tiên CPU "Cao" cho Lightroom đang chạy (Windows). Không cần admin.
#[cfg(windows)]
fn lightroom_priority_high() -> Result<u32, String> {
    let out = powershell(
        "$n=0; Get-Process -Name Lightroom -ErrorAction SilentlyContinue | ForEach-Object { $_.PriorityClass='High'; $n++ }; $n",
    )?;
    Ok(out.trim().parse().unwrap_or(0))
}
#[cfg(not(windows))]
fn lightroom_priority_high() -> Result<u32, String> {
    Err("unsupported".into())
}

// ─── Theo dõi Lightroom mở → chờ rồi tắt app nền ───────────────────────────

#[derive(Clone, Default)]
struct WatchCfg {
    enabled: bool,
    delay: u64,
    names: Vec<String>,
    priority: bool,
}

static WATCH: LazyLock<Mutex<WatchCfg>> = LazyLock::new(|| Mutex::new(WatchCfg::default()));
static WATCH_STARTED: std::sync::Once = std::sync::Once::new();

pub fn set_watch(app: &tauri::AppHandle, enabled: bool, delay: u64, names: Vec<String>, priority: bool) {
    *WATCH.lock().unwrap() = WatchCfg { enabled, delay: delay.clamp(15, 900), names, priority };
    let app = app.clone();
    WATCH_STARTED.call_once(move || {
        std::thread::spawn(move || {
            // Lightroom mở lúc nào; đã xử lý lượt mở này chưa.
            let mut seen: Option<Instant> = None;
            let mut done = false;
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let cfg = WATCH.lock().unwrap().clone();
                if !cfg.enabled {
                    seen = None;
                    done = false;
                    continue;
                }
                let running = processes().iter().any(|p| is_lightroom(&p.name));
                if !running {
                    seen = None;
                    done = false;
                    continue;
                }
                let since = *seen.get_or_insert_with(Instant::now);
                if done || since.elapsed() < Duration::from_secs(cfg.delay) {
                    continue;
                }
                // Chờ đủ thời gian để Lightroom nhận bản quyền xong rồi mới tắt nền.
                done = true;
                let killed = kill_background(&cfg.names);
                let prio = if cfg.priority { lightroom_priority_high().unwrap_or(0) } else { 0 };
                let _ = app.emit("adobe-event", json!({ "kind": "lightroom", "killed": killed, "priority": prio }));
            }
        });
    });
}

// ─── Thông tin máy ─────────────────────────────────────────────────────────

fn home() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default()
}

/// Tổng dung lượng thư mục (MB), dừng ở 300k file để không quét mãi.
fn dir_size_mb(p: &Path) -> Option<f64> {
    if !p.exists() {
        return None;
    }
    let mut total: u64 = 0;
    let mut stack = vec![p.to_path_buf()];
    let mut n = 0u32;
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            n += 1;
            if n > 300_000 {
                return Some(total as f64 / 1_048_576.0);
            }
            let Ok(md) = e.metadata() else { continue };
            if md.is_dir() {
                stack.push(e.path());
            } else {
                total += md.len();
            }
        }
    }
    Some((total as f64 / 1_048_576.0 * 10.0).round() / 10.0)
}

fn adobe_apps() -> Vec<Value> {
    let mut apps = Vec::new();
    #[cfg(windows)]
    {
        let base = Path::new(r"C:\Program Files\Adobe");
        let lr = base.join("Adobe Lightroom Classic").join("Lightroom.exe");
        if lr.exists() {
            apps.push(json!({ "app": "lightroom", "name": "Lightroom Classic", "exe": lr.to_string_lossy() }));
        }
        if let Ok(rd) = std::fs::read_dir(base) {
            let mut ps: Vec<PathBuf> = rd
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.file_name().map(|n| n.to_string_lossy().starts_with("Adobe Photoshop")).unwrap_or(false))
                .map(|p| p.join("Photoshop.exe"))
                .filter(|p| p.exists())
                .collect();
            ps.sort();
            if let Some(p) = ps.last() {
                let name = p.parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                apps.push(json!({ "app": "photoshop", "name": name, "exe": p.to_string_lossy() }));
            }
        }
    }
    #[cfg(not(windows))]
    {
        let lr = Path::new("/Applications/Adobe Lightroom Classic/Adobe Lightroom Classic.app");
        if lr.exists() {
            apps.push(json!({ "app": "lightroom", "name": "Lightroom Classic", "exe": lr.to_string_lossy() }));
        }
        if let Ok(rd) = std::fs::read_dir("/Applications") {
            let mut ps: Vec<PathBuf> = rd
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.file_name().map(|n| n.to_string_lossy().starts_with("Adobe Photoshop")).unwrap_or(false))
                .collect();
            ps.sort();
            if let Some(p) = ps.last() {
                let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                apps.push(json!({ "app": "photoshop", "name": name, "exe": p.to_string_lossy() }));
            }
        }
    }
    apps
}

fn open_app(app: &str) -> Result<(), String> {
    let apps = adobe_apps();
    let exe = apps
        .iter()
        .find(|a| a["app"] == app)
        .and_then(|a| a["exe"].as_str())
        .ok_or("app_not_found")?;
    #[cfg(windows)]
    let r = Command::new(exe).spawn();
    #[cfg(not(windows))]
    let r = Command::new("open").arg(exe).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

fn catalog_path() -> Option<String> {
    #[cfg(windows)]
    {
        let appdata = std::env::var_os("APPDATA").map(PathBuf::from)?;
        let p = appdata.join(r"Adobe\Lightroom\Preferences\Lightroom Classic CC 7 Preferences.agprefs");
        let text = std::fs::read_to_string(p).ok()?;
        parse_agprefs_catalog(&text)
    }
    #[cfg(not(windows))]
    {
        let out = run("defaults", &["read", "com.adobe.LightroomClassicCC7", "libraryToLoad20"]).ok()?;
        let s = out.trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

fn catalog_info() -> Value {
    let Some(path) = catalog_path() else { return Value::Null };
    let p = Path::new(&path);
    let size = std::fs::metadata(p).map(|m| (m.len() as f64 / 1_048_576.0).round()).ok();
    // Bộ preview nằm cạnh catalog: "<tên> Previews.lrdata".
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let previews = p.parent().map(|d| d.join(format!("{stem} Previews.lrdata"))).and_then(|d| dir_size_mb(&d));
    json!({ "path": path, "exists": p.exists(), "size_mb": size, "previews_mb": previews })
}

fn acr_cache() -> Value {
    let cands: Vec<PathBuf> = if cfg!(windows) {
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_default();
        vec![local.join(r"Adobe\CameraRaw\Cache2"), local.join(r"Adobe\CameraRaw\Cache")]
    } else {
        let h = home();
        vec![h.join("Library/Caches/Adobe Camera Raw 2"), h.join("Library/Caches/Adobe Camera Raw")]
    };
    for c in cands {
        if let Some(mb) = dir_size_mb(&c) {
            return json!({ "path": c.to_string_lossy(), "size_mb": mb });
        }
    }
    Value::Null
}

#[cfg(windows)]
const WIN_INFO_PS: &str = r#"
$ErrorActionPreference='SilentlyContinue'
$o=[ordered]@{}
$os=Get-CimInstance Win32_OperatingSystem
$cs=Get-CimInstance Win32_ComputerSystem
$cpu=Get-CimInstance Win32_Processor | Select-Object -First 1
$o.os="$($os.Caption) $($os.Version)"
$o.cpu="$($cpu.Name)".Trim()
$o.cores=[int]$cpu.NumberOfCores
$o.threads=[int]$cpu.NumberOfLogicalProcessors
$o.ram_gb=[math]::Round($cs.TotalPhysicalMemory/1GB,1)
$vr=@{}
Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' | ForEach-Object { $q=$_.'HardwareInformation.qwMemorySize'; if($q){ $vr["$($_.DriverDesc)"]=[math]::Round($q/1MB) } }
$o.gpus=@(Get-CimInstance Win32_VideoController | ForEach-Object { $m=$vr["$($_.Name)"]; if(-not $m){ $m=[math]::Round($_.AdapterRAM/1MB) }; [ordered]@{ name="$($_.Name)"; vram_mb=[int]$m } })
$o.screens=@(Get-CimInstance Win32_VideoController | Where-Object { $_.CurrentHorizontalResolution } | ForEach-Object { [ordered]@{ w=[int]$_.CurrentHorizontalResolution; h=[int]$_.CurrentVerticalResolution } })
$pd=@{}; Get-PhysicalDisk | ForEach-Object { $pd["$($_.DeviceId)"]=$_ }
$o.disks=@(Get-Partition | Where-Object { $_.DriveLetter } | ForEach-Object { $d=$pd["$($_.DiskNumber)"]; $v=Get-Volume -DriveLetter $_.DriveLetter; [ordered]@{ mount="$($_.DriveLetter):"; media="$($d.MediaType)"; bus="$($d.BusType)"; free_gb=[math]::Round($v.SizeRemaining/1GB); total_gb=[math]::Round($v.Size/1GB) } })
$o.services=@(Get-Service -Name AdobeUpdateService,AGSService,AGMService,AdobeARMservice | ForEach-Object { [ordered]@{ name=$_.Name; start="$($_.StartType)"; status="$($_.Status)" } })
$o | ConvertTo-Json -Depth 4 -Compress
"#;

#[cfg(windows)]
fn os_info() -> Value {
    let mut v: Value = powershell(WIN_INFO_PS).ok().and_then(|s| serde_json::from_str(s.trim()).ok()).unwrap_or(json!({}));
    if let Ok(out) = run("powercfg", &["/getactivescheme"]) {
        if let Some((guid, name)) = parse_active_scheme(&out) {
            v["power"] = json!({ "guid": guid, "name": name, "high": guid == HIGH_PERF_GUID || guid == "e9a42b02-d5df-448d-aa00-03f14749eb61" });
        }
    }
    v
}

#[cfg(not(windows))]
fn os_info() -> Value {
    let sys = |k: &str| run("sysctl", &["-n", k]).map(|s| s.trim().to_string()).unwrap_or_default();
    let ram = sys("hw.memsize").parse::<f64>().unwrap_or(0.0) / 1_073_741_824.0;
    let ver = run("sw_vers", &["-productVersion"]).map(|s| s.trim().to_string()).unwrap_or_default();
    let mut gpus = Vec::new();
    let mut screens = Vec::new();
    if let Ok(text) = run("system_profiler", &["SPDisplaysDataType", "-json"]) {
        if let Ok(j) = serde_json::from_str::<Value>(&text) {
            for g in j["SPDisplaysDataType"].as_array().cloned().unwrap_or_default() {
                let vram = g["spdisplays_vram"].as_str().or(g["spdisplays_vram_shared"].as_str()).unwrap_or("");
                let mb = vram.split_whitespace().next().and_then(|n| n.parse::<f64>().ok()).map(|n| if vram.contains("GB") { n * 1024.0 } else { n });
                gpus.push(json!({ "name": g["sppci_model"].as_str().unwrap_or(""), "vram_mb": mb, "shared": g["spdisplays_vram_shared"].is_string() || g["sppci_model"].as_str().unwrap_or("").starts_with("Apple") }));
                for d in g["spdisplays_ndrvs"].as_array().cloned().unwrap_or_default() {
                    // "_spdisplays_pixels": "3456 x 2234"
                    let px = d["_spdisplays_pixels"].as_str().unwrap_or("");
                    let nums: Vec<i64> = px.split(|c: char| !c.is_ascii_digit()).filter_map(|s| s.parse().ok()).collect();
                    if nums.len() >= 2 {
                        screens.push(json!({ "w": nums[0], "h": nums[1] }));
                    }
                }
            }
        }
    }
    let mut disks = Vec::new();
    if let Ok(text) = run("system_profiler", &["SPStorageDataType", "-json"]) {
        if let Ok(j) = serde_json::from_str::<Value>(&text) {
            for d in j["SPStorageDataType"].as_array().cloned().unwrap_or_default() {
                let media = d["physical_drive"]["medium_type"].as_str().unwrap_or("").to_ascii_uppercase();
                disks.push(json!({
                    "mount": d["mount_point"].as_str().unwrap_or(""),
                    "media": media,
                    "bus": d["physical_drive"]["protocol"].as_str().unwrap_or(""),
                    "free_gb": (d["free_space_in_bytes"].as_f64().unwrap_or(0.0) / 1e9).round(),
                    "total_gb": (d["size_in_bytes"].as_f64().unwrap_or(0.0) / 1e9).round(),
                }));
            }
        }
    }
    json!({
        "os": format!("macOS {ver}"),
        "cpu": sys("machdep.cpu.brand_string"),
        "cores": sys("hw.physicalcpu").parse::<i64>().unwrap_or(0),
        "threads": sys("hw.logicalcpu").parse::<i64>().unwrap_or(0),
        "ram_gb": (ram * 10.0).round() / 10.0,
        "gpus": gpus,
        "screens": screens,
        "disks": disks,
    })
}

/// Toàn bộ thông tin cho trang Tối ưu Adobe (chạy vài giây — gọi từ luồng riêng).
pub fn machine_info() -> Value {
    let mut v = os_info();
    let running: Vec<String> = {
        let mut r: Vec<String> = processes()
            .into_iter()
            .map(|p| p.name)
            .filter(|n| BG_PROCS.iter().any(|(b, _)| b.eq_ignore_ascii_case(n)) || is_lightroom(n))
            .collect();
        r.sort();
        r.dedup();
        r
    };
    v["running"] = json!(running);
    v["apps"] = json!(adobe_apps());
    v["catalog"] = catalog_info();
    v["acr_cache"] = acr_cache();
    v["bg_procs"] = json!(BG_PROCS.iter().map(|(n, g)| json!({ "name": n, "group": g })).collect::<Vec<_>>());
    v["platform"] = json!(if cfg!(windows) { "windows" } else { "mac" });
    if cfg!(windows) {
        v["gpu_pref"] = gpu_pref_read();
    }
    v
}

// ─── GPU ưu tiên (Windows: máy có card rời + card tích hợp) ────────────────

#[cfg(windows)]
fn reg_read(exe: &str) -> Option<String> {
    let out = run("reg", &["query", GPU_KEY, "/v", exe]).ok()?;
    let line = out.lines().find(|l| l.contains("REG_SZ"))?;
    Some(line.split("REG_SZ").nth(1)?.trim().to_string())
}

#[cfg(windows)]
fn gpu_pref_read() -> Value {
    let mut m = serde_json::Map::new();
    for a in adobe_apps() {
        if let Some(exe) = a["exe"].as_str() {
            m.insert(exe.to_string(), reg_read(exe).map(Value::String).unwrap_or(Value::Null));
        }
    }
    Value::Object(m)
}
#[cfg(not(windows))]
fn gpu_pref_read() -> Value {
    Value::Null
}

/// Đặt "Hiệu suất cao" (card rời) cho Lightroom + Photoshop. Trả giá trị cũ.
#[cfg(windows)]
fn gpu_pref_set() -> Result<Value, String> {
    let before = gpu_pref_read();
    let obj = before.as_object().cloned().unwrap_or_default();
    if obj.is_empty() {
        return Err("no_adobe_apps".into());
    }
    for exe in obj.keys() {
        run("reg", &["add", GPU_KEY, "/v", exe, "/t", "REG_SZ", "/d", "GpuPreference=2;", "/f"])?;
    }
    Ok(before)
}

#[cfg(windows)]
fn gpu_pref_restore(backup: &Value) -> Result<(), String> {
    let apps: Vec<String> = adobe_apps().iter().filter_map(|a| a["exe"].as_str().map(String::from)).collect();
    for (exe, prev) in backup.as_object().cloned().unwrap_or_default() {
        // Chỉ đụng tới đúng file Adobe đã đặt — không ghi khoá lạ từ giao diện.
        if !apps.contains(&exe) {
            continue;
        }
        match prev.as_str() {
            Some(s) if s.starts_with("GpuPreference=") && s.len() < 40 => {
                run("reg", &["add", GPU_KEY, "/v", &exe, "/t", "REG_SZ", "/d", s, "/f"])?;
            }
            _ => {
                let _ = run("reg", &["delete", GPU_KEY, "/v", &exe, "/f"]);
            }
        }
    }
    Ok(())
}

// ─── Lệnh cho giao diện ────────────────────────────────────────────────────

/// Một thao tác tối ưu. Trả giá trị cũ (nếu có) để giao diện lưu và khôi phục.
pub fn apply(action: &str, arg: &Value) -> Result<Value, String> {
    match action {
        "kill_bg" => {
            let names: Vec<String> = arg.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            Ok(json!(kill_background(&names)))
        }
        "priority_high" => lightroom_priority_high().map(|n| json!(n)),
        // Chỉ mở app Adobe app tự tìm thấy — không nhận đường dẫn từ giao diện.
        "open_app" => open_app(arg.as_str().unwrap_or("")).map(|_| Value::Null),
        #[cfg(windows)]
        "power_high" => {
            let out = run("powercfg", &["/getactivescheme"])?;
            let (prev, _) = parse_active_scheme(&out).ok_or("powercfg_parse")?;
            if run("powercfg", &["/setactive", HIGH_PERF_GUID]).is_err() {
                // Máy chỉ có Balanced (Modern Standby) thì gói Hiệu suất cao bị ẩn:
                // nhân bản ra rồi bật. Không được thì báo rõ.
                let dup = run("powercfg", &["-duplicatescheme", HIGH_PERF_GUID]).map_err(|_| "no_high_perf".to_string())?;
                let guid = dup.split_whitespace().find(|w| valid_guid(w)).ok_or("no_high_perf")?.to_string();
                run("powercfg", &["/setactive", &guid]).map_err(|_| "no_high_perf".to_string())?;
            }
            Ok(json!(prev))
        }
        #[cfg(windows)]
        "power_restore" => {
            let guid = arg.as_str().filter(|g| valid_guid(g)).ok_or("bad_guid")?;
            run("powercfg", &["/setactive", guid]).map(|_| Value::Null)
        }
        #[cfg(windows)]
        "gpu_pref_set" => gpu_pref_set(),
        #[cfg(windows)]
        "gpu_pref_restore" => gpu_pref_restore(arg).map(|_| Value::Null),
        #[cfg(windows)]
        "services_manual" => {
            let script: String = SERVICES.iter().map(|s| format!("sc.exe config {s} start= demand | Out-Null\n")).collect::<String>() + "exit 0";
            powershell_admin(&script).map(|_| Value::Null)
        }
        #[cfg(windows)]
        "services_restore" => {
            let mut script = String::new();
            for (name, start) in arg.as_object().cloned().unwrap_or_default() {
                if !SERVICES.contains(&name.as_str()) {
                    continue;
                }
                let mode = match start.as_str().unwrap_or("") {
                    "Automatic" => "auto",
                    "Disabled" => "disabled",
                    _ => "demand",
                };
                script.push_str(&format!("sc.exe config {name} start= {mode} | Out-Null\n"));
            }
            if script.is_empty() {
                return Ok(Value::Null);
            }
            script.push_str("exit 0");
            powershell_admin(&script).map(|_| Value::Null)
        }
        _ => Err("unsupported".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_kills_main_apps() {
        for n in ["Lightroom", "Photoshop", "Adobe Bridge", "Adobe Lightroom Classic", "Adobe Photoshop 2025"] {
            assert!(!killable(n), "{n}");
        }
        assert!(killable("CCXProcess"));
        assert!(killable("ccxprocess"));
        assert!(!killable("explorer"));
        assert!(!killable("notepad"));
    }

    #[test]
    fn parses_powercfg() {
        let out = "Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)\r\n";
        assert_eq!(parse_active_scheme(out), Some(("381b4222-f694-41f0-9685-ff5bb260df2e".into(), "Balanced".into())));
        let vi = "GUID Lược đồ Nguồn: 8C5E7FDA-E8BF-4A96-9A85-A6E23A8C635C  (Hiệu suất cao)";
        assert_eq!(parse_active_scheme(vi).unwrap().0, HIGH_PERF_GUID);
        assert!(!valid_guid("abc; del C:"));
    }

    #[test]
    fn parses_catalog_pref() {
        let t = "prefs = {\n\tlibraryToLoad20 = \"D:\\\\LR\\\\Studio Catalog.lrcat\",\n}";
        assert_eq!(parse_agprefs_catalog(t).as_deref(), Some(r"D:\LR\Studio Catalog.lrcat"));
        assert_eq!(parse_agprefs_catalog("x = 1"), None);
    }
}
