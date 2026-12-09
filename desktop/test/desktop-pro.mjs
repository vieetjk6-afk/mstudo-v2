/* Kiểm thử phần TÍNH TOÁN của MStudo Desktop 1.4:
 *   - Tối ưu Adobe (ui/pro-core.js): ổ SSD/HDD, preview Lightroom, cache Camera
 *     Raw, danh sách gợi ý.
 *   - Album từ máy studio (ui/pro-core.js + src/lib/local-album-core.ts): ảnh
 *     đăng album, chữ ký thay đổi, thư mục cho máy chủ ảnh, tên thư mục hợp
 *     đồng theo định dạng studio chọn.
 *   - Vài chốt an toàn đọc từ NGUỒN (Rust + máy chủ + trang khách).
 * Chạy: node --experimental-strip-types desktop/test/desktop-pro.mjs
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dir = import.meta.dirname;
await import(pathToFileURL(resolve(dir, "../ui/pro-core.js")).href);
const P = globalThis.ProCore;
const C = await import(pathToFileURL(resolve(dir, "../../src/lib/local-album-core.ts")).href);

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

/* ── Tối ưu Adobe ───────────────────────────────────────────────────────── */
const disks = [
  { mount: "C:", media: "SSD", bus: "NVMe", free_gb: 80, total_gb: 476 },
  { mount: "D:", media: "HDD", bus: "SATA", free_gb: 900, total_gb: 1863 },
  { mount: "E:", media: "Unspecified", bus: "NVMe", free_gb: 400, total_gb: 953 },
];
check("ổ theo ký tự (không phân biệt hoa thường)", P.diskOf("d:\\LR\\Catalog.lrcat", disks)?.mount, "D:");
check("NVMe không rõ loại vẫn là SSD", P.isSsd(disks[2]), true);
check("HDD", P.isSsd(disks[1]), false);
check("macOS: điểm gắn dài nhất", P.diskOf("/Volumes/Data/LR/a.lrcat", [{ mount: "/" }, { mount: "/Volumes/Data" }])?.mount, "/Volumes/Data");
check("preview theo màn 4K", P.previewSize([{ w: 1920, h: 1080 }, { w: 3840, h: 2160 }]), 2880);
check("preview màn 2K", P.previewSize([{ w: 2560, h: 1440 }]), 2560);
check("preview màn Full HD", P.previewSize([{ w: 1920, h: 1080 }]), 1680);
check("cache Camera Raw theo chỗ trống", [P.acrCacheGb(500), P.acrCacheGb(150), P.acrCacheGb(70), P.acrCacheGb(10)], [50, 30, 20, 10]);

const info = {
  platform: "windows",
  ram_gb: 15.9,
  gpus: [{ name: "Intel(R) UHD Graphics 770", vram_mb: 128 }, { name: "NVIDIA GeForce RTX 3060", vram_mb: 12288 }],
  screens: [{ w: 2560, h: 1440 }],
  disks,
  power: { guid: "381b4222-f694-41f0-9685-ff5bb260df2e", name: "Balanced", high: false },
  catalog: { path: "D:\\LR\\Studio.lrcat", size_mb: 3500, previews_mb: 80000 },
  acr_cache: { path: "C:\\x", size_mb: 1024 },
  apps: [{ app: "lightroom" }, { app: "photoshop" }],
  services: [{ name: "AdobeUpdateService", start: "Automatic" }, { name: "AGSService", start: "Manual" }],
  running: ["CCXProcess", "CoreSync"],
  gpu_pref: { "C:\\Program Files\\Adobe\\Adobe Lightroom Classic\\Lightroom.exe": null },
};
const recs = P.recommend(info, { watch: false });
const ids = (lv) => recs.filter((r) => r.level === lv).map((r) => r.id).sort();
check("cảnh báo: RAM < 16, catalog trên HDD, chạy card tích hợp, chế độ điện", ids("warn"), ["catalog_disk", "gpu_pref", "power", "ram"]);
check("gợi ý cảnh báo xếp trước", recs[0].level, "warn");
check("thao tác app tự làm được", recs.filter((r) => r.action).map((r) => r.action).sort(), ["gpu_pref_set", "kill_bg", "power_high", "services_manual", "watch_on"]);
check("gợi ý chưa đạt nào cũng có nút (làm / hướng dẫn / mở thư mục)", recs.filter((r) => r.level !== "ok").every((r) => r.action || r.guide || r.folder), true);
check("hướng dẫn trong app Adobe kèm nút mở đúng app", ["ram", "catalog_size", "previews", "preview", "acr_cache", "ps_memory"].map((id) => recs.find((r) => r.id === id)?.guide?.app), ["lightroom", "lightroom", "lightroom", "lightroom", "lightroom", "photoshop"]);
check("catalog HDD: mở thư mục catalog", recs.find((r) => r.id === "catalog_disk").folder, "D:\\LR");
check("không cài Photoshop thì không có nút mở Photoshop", P.recommend({ ...info, apps: [{ app: "lightroom" }] }).every((r) => r.guide?.app !== "photoshop"), true);
check("đã bật tự tắt thì không gợi ý nữa", P.recommend(info, { watch: true }).some((r) => r.id === "watch"), false);
check("cache Camera Raw đặt trên SSD trống nhiều nhất", recs.find((r) => r.id === "acr_cache").title, "Cache Camera Raw: 50 GB trên ổ E:");
check("scratch disk Photoshop: SSD không phải ổ C", recs.find((r) => r.id === "ps_memory").detail.includes("ổ E:"), true);
check("macOS không có gợi ý điện / dịch vụ", P.recommend({ ...info, platform: "mac", power: null, services: [] }).some((r) => r.id === "power" || r.id === "services"), false);

/* ── Album từ máy studio ────────────────────────────────────────────────── */
const tree = [
  { path: "Photo/JPG Goc", role: "selection", excluded: false },
  { path: "Photo/Raw", role: null, excluded: true },
  { path: "Photo/File ChinhSua", role: "delivery", excluded: false },
  { path: "Video/Video Goc", role: null, excluded: true },
  { path: "Video/Video HoanThien", role: "delivery", excluded: false },
];
check("thư mục album khi bật Drive (có video)", P.albumDirs(tree, false), { selection: ["Photo/JPG Goc"], delivery: ["Photo/File ChinhSua", "Video/Video HoanThien"] });
check("tắt Drive: chỉ thư mục ảnh", P.albumDirs(tree, true), { selection: ["Photo/JPG Goc"], delivery: ["Photo/File ChinhSua"] });

const now = 10_000_000;
const scans = [
  { dir: "Photo/JPG Goc", role: "selection", files: [
    { name: "IMG_10.JPG", kind: "photo", size: 5, mtime_ms: 1, path: "/b/Photo/JPG Goc/IMG_10.JPG" },
    { name: "IMG_2.JPG", kind: "photo", size: 5, mtime_ms: 1, path: "/b/Photo/JPG Goc/IMG_2.JPG" },
    { name: "IMG_3.HEIC", kind: "photo", size: 5, mtime_ms: 1, path: "p3" },
    { name: "IMG_4.JPG", kind: "photo", size: 5, mtime_ms: now - 5_000, path: "p4" },
    { name: ".DS_Store.jpg", kind: "photo", size: 1, mtime_ms: 1, path: "p5" },
  ] },
  { dir: "Video/Video HoanThien", role: "delivery", files: [{ name: "Phim.mp4", kind: "video", size: 9, mtime_ms: 1, path: "p6" }] },
];
const all = P.publishFiles(scans, { now });
check("thứ tự tự nhiên, bỏ file đang chép dở + file ẩn", all.map((f) => f.local_id), ["Photo/JPG Goc/IMG_2.JPG", "Photo/JPG Goc/IMG_3.HEIC", "Photo/JPG Goc/IMG_10.JPG", "Video/Video HoanThien/Phim.mp4"]);
check("tắt Drive: chỉ JPG/PNG (tạo được ảnh thu nhỏ)", P.publishFiles(scans, { now, thumbMode: true }).map((f) => f.name), ["IMG_2.JPG", "IMG_10.JPG"]);
const sig1 = P.signature(all);
{
  const sub = [{ dir: "_anh", role: "selection", rootName: "Ky yeu", files: [
    { name: "a.jpg", rel: "2/a.jpg", kind: "photo", size: 1, mtime_ms: 1 },
    { name: "b.jpg", rel: "1/b.jpg", kind: "photo", size: 1, mtime_ms: 1 },
    { name: "c.jpg", rel: "c.jpg", kind: "photo", size: 1, mtime_ms: 1 },
    { name: "d.jpg", rel: "10/x/d.jpg", kind: "photo", size: 1, mtime_ms: 1 },
    { name: "e.jpg", rel: ".an/e.jpg", kind: "photo", size: 1, mtime_ms: 1 },
  ] }];
  check("thư mục con → mục album (gốc trước, tên tự nhiên, bỏ thư mục ẩn)", P.publishFiles(sub, { now, thumbMode: true }).map((f) => `${f.local_id}|${f.section}`),
    ["_anh/c.jpg|Ky yeu", "_anh/1/b.jpg|1", "_anh/2/a.jpg|2", "_anh/10/x/d.jpg|10"]);
  check("không có thư mục con → album một mục", P.publishFiles([{ ...sub[0], files: [sub[0].files[2]] }], { now, thumbMode: true }).map((f) => f.section), [null]);
}
check("máy chủ ảnh phục vụ ảnh trong thư mục con của thư mục tự chọn", /parts\.len\(\) >= 2 && parts\[0\]\.eq_ignore_ascii_case\(m\)/.test(readFileSync(resolve(dir, "../src-tauri/src/localsrv.rs"), "utf8")), true);
check("chữ ký không đổi khi file không đổi", P.signature(P.publishFiles(scans, { now })), sig1);
check("chữ ký đổi khi file đổi", P.signature(all.map((f, i) => (i ? f : { ...f, size: 6 }))) !== sig1, true);
check("chỉ tạo lại ảnh thu nhỏ cho file mới / đã sửa", P.thumbsNeeded(all.filter((f) => f.name.endsWith(".JPG")), { "Photo/JPG Goc/IMG_2.JPG": { id: "x", size: 5, mtime: 1 } }).map((f) => f.name), ["IMG_10.JPG"]);
check("thư mục cho máy chủ ảnh", P.albumRoots({ c1: { base: "/b", dirs: { selection: ["Photo/JPG Goc"], delivery: [] }, albums: [{ id: "a1" }] } }),
  [{ album_id: "a1", base: "/b", dirs: ["Photo/JPG Goc"], mount: null }]);
check("thư mục tự chọn → link ảo _chon/_giao", P.albumRoots({ c1: { roots: [{ base: "/b", dirs: ["Photo/JPG Goc"] }, { base: "/x/Giao", mount: "_giao" }], albums: [{ id: "a1" }, { id: "a2" }] } }).map((r) => `${r.album_id}:${r.base}:${r.mount || r.dirs.join(",")}`),
  ["a1:/b:Photo/JPG Goc", "a1:/x/Giao:_giao", "a2:/b:Photo/JPG Goc", "a2:/x/Giao:_giao"]);
const pj = (...a) => a.join("/");
const src1 = P.contractSources({ tree, thumbMode: false, base: "/b", custom: { delivery: "/x/Giao" }, join: pj });
check("thư mục riêng của hợp đồng đè thư mục mặc định đúng vai", src1.scans.map((x) => `${x.role}:${x.abs}:${x.dir}`), ["selection:/b/Photo/JPG Goc:Photo/JPG Goc", "delivery:/x/Giao:_giao"]);
check("roots: mặc định + thư mục riêng", src1.roots, [{ base: "/b", dirs: ["Photo/JPG Goc"] }, { base: "/x/Giao", mount: "_giao" }]);
check("không có thư mục hợp đồng vẫn dùng được thư mục riêng", P.contractSources({ tree, thumbMode: true, base: "", custom: { selection: "/s" }, join: pj }).roots, [{ base: "/s", mount: "_chon" }]);
check("kiểu link: riêng hợp đồng đè mặc định", [P.effectiveMode("c1", [{ contract_id: "c1", link_mode: "drive" }], "local"), P.effectiveMode("c2", [], "local"), P.effectiveMode("c3", [], undefined)], ["drive", "local", "drive"]);

/* ── Tên thư mục hợp đồng theo định dạng ────────────────────────────────── */
const c = { code: "HD-07", client_name: "Nguyễn Thị Đào", client_phone: "0901234567", event_date: "2026-12-06", title: "Cưới" };
check("định dạng mặc định, bỏ dấu", C.localFolderName("Hop dong {ma} - {khach} - {sdt}", c), "Hop dong HD-07 - Nguyen Thi Dao - 0901234567");
check("ngày + khách", C.localFolderName("{ngay} {khach}", c), "06-12-2026 Nguyen Thi Dao");
check("ô trống không để lại gạch thừa", C.localFolderName("{ma} - {sdt} - {khach}", { ...c, client_phone: "" }), "HD-07 - Nguyen Thi Dao");
check("ký tự cấm trong tên thư mục bị thay", C.localFolderName("{khach}", { client_name: 'A/B:C*?"<>|D' }), "A B C D");
check("định dạng phải có ít nhất một ô", [C.validFolderFormat("abc"), C.validFolderFormat("{khach}"), C.validFolderFormat("")], [false, true, false]);

/* ── Chốt an toàn đọc từ nguồn ──────────────────────────────────────────── */
const rd = (p) => readFileSync(resolve(dir, p), "utf8");
const ls = rd("../src-tauri/src/localsrv.rs");
const ad = rd("../src-tauri/src/adobe.rs");
const srv = rd("../../src/lib/local-album.ts");
const page = rd("../../src/app/a/[slug]/page.tsx");
check("máy chủ ảnh chỉ nghe 127.0.0.1", ls.includes('tiny_http::Server::http(("127.0.0.1", PORT))'), true);
check("link ảnh phải đúng khoá ký của album", ls.includes("ct_eq(&album_token(&st.secret, album), token)"), true);
check("chặn symlink / đường dẫn ra ngoài thư mục hợp đồng", ls.includes("real.starts_with(&real_base)"), true);
check("Rust và máy chủ ký cùng một chuỗi", ls.includes('format!("album:{album_id}")') && srv.includes("update(`album:${albumId}`)"), true);
check("token cloudflared qua biến môi trường (không lộ ở danh sách tiến trình)", ls.includes('.env("TUNNEL_TOKEN", token)'), true);
check("không bao giờ tắt Lightroom/Photoshop/Bridge", ad.includes('["lightroom", "photoshop", "bridge"'), true);
check("tắt tiến trình không kéo theo cây con (/T)", /taskkill", &\["\/F", "\/PID"/.test(ad) && !ad.includes('"/T"'), true);
check("album có mật khẩu không lộ khoá ký link ảnh", page.includes("!hasPassword ? await loadAlbumLocal("), true);
const acc = rd("../../src/app/api/a/[slug]/access/route.ts");
check("album có mật khẩu: link ảnh máy studio chỉ gửi SAU khi kiểm mật khẩu", acc.indexOf("loadAlbumLocal(admin") > acc.indexOf("bcrypt.compare(password"), true);
const acc2 = rd("../../src/app/api/album/[slug]/access/route.ts");
check("album giao khách có mật khẩu: như trên", acc2.indexOf("loadAlbumLocal(admin") > acc2.indexOf("wrong_password"), true);
check("album V1 cũng dùng địa chỉ ảnh chung", ["../../src/app/a/[slug]/CustomerAlbum.tsx", "../../src/app/album/[slug]/GalleryView.tsx"].every((f) => { const t = rd(f); return t.includes("useAlbumImg()") && !/(?<![\w.])(thumbnailUrl|fullImageUrl|originalImageUrl)\(/.test(t); }), true);
check("bỏ mục album: gỡ ảnh khỏi mục TRƯỚC khi xoá nguồn (không mất lượt chọn)", /update\(\{ source_id: null \}\)[\s\S]{0,200}album_sources"\)\.delete\(\)/.test(srv), true);
check("dọn ảnh thu nhỏ không xoá thư mục mục album", /mimeType !== FOLDER_MIME/.test(srv), true);
check("thư mục riêng không ghi đè album Drive (chỉ nhận album thumb của luồng máy)", /async function localThumbAlbum[\s\S]{0,400}\.eq\("fallback", "thumb"\)/.test(srv), true);
check("giao diện tối: không còn màu nền cứng trong CSS", (() => { const css = rd("../ui/style.css"); const body = css.split(':root[data-theme="dark"]')[1].split("}").slice(1).join("}"); return !/background:\s*#(?!fff\b)[0-9a-f]{3,6}/i.test(body); })(), true);
check("ảnh không đi qua máy chủ mstudo", !/\/api\/img/.test(rd("../../src/app/a/[slug]/LocalAlbumImg.tsx").split("raw: rawImageUrl")[0].replace(/\/\*[\s\S]*?\*\//g, "")), true);

{
  const g = P.overallProgress(120, 1200, () => 0);
  check("tiến trình cả album: đợt đầu", g.map({ done: 10, bytes: 100, current: "a.jpg" }), { done: 10, total: 120, bytes: 100, total_bytes: 1200, current: "a.jpg" });
  g.next(50, 500); g.next(50, 500);
  check("tiến trình cả album: cộng dồn các đợt trước", g.map({ done: 5, bytes: 50 }), { done: 105, total: 120, bytes: 1050, total_bytes: 1200, current: "" });
  check("tiến trình cả album: không vượt tổng", g.map({ done: 99, bytes: 9999 }).done, 120);
}
{
  let t = 1000; const calls = [];
  const lp = P.livePublisher(async (k, left) => { calls.push(left); return "ghi chú " + left; }, 60_000, () => t);
  check("đăng dần: chưa gọi thì chưa fired", lp.fired(), false);
  await lp({}, 100); t += 30_000; const n2 = await lp({}, 50); t += 31_000; await lp({}, 10);
  check("đăng dần: lượt đầu ngay, sau đó tối đa 1 phút/lượt", calls, [100, 10]);
  check("đăng dần: lượt bị bỏ qua vẫn trả ghi chú gần nhất", n2, "ghi chú 100");
  check("đăng dần: fired sau lượt đầu", lp.fired(), true);
}
const pjs = rd("../ui/pro.js");
check("đăng dần: dừng giữa chừng thì chốt phần đã xong, bỏ báo đang tải", (pjs.match(/live\.fired\(\)/g) || []).length, 2);
check("một lượt đăng mỗi lúc: hợp đồng + album thư mục cùng qua khoá", /const publishContract = \(c, manual\) => exclusive\(/.test(pjs) && /const publishFolder = \(key, manual\) => exclusive\(/.test(pjs), true);
check("tự đăng định kỳ nhường lượt đăng tay", /localBusy \|\| pubLock \|\|/.test(pjs) && (pjs.match(/if \(pubLock\) return;/g) || []).length === 2, true);
{
  const au = rd("../../src/lib/desktop/auth.ts");
  check("gói Photographer Plus dùng được app (thiết bị + phiên web)", /tier !== "full" && tier !== "plus"/.test(au) && /requireStudio\("plus"\)/.test(au) && /requireStudio\("plus"\)/.test(rd("../../src/app/api/desktop/devices/route.ts")), true);
  check("Drive của studio vẫn chỉ gói Studio: token + kết nối khoá với Photo+", /studioDriveAllowed\(auth\)\) return NextResponse\.json\(\{ error: "not_connected" \}/.test(rd("../../src/app/api/desktop/drive/token/route.ts")) && /planLocked: true/.test(rd("../../src/app/api/desktop/drive/connect/route.ts")), true);
  check("Photo+: cây thư mục hợp đồng trên máy (không tạo trên Drive)", /\(!driveOk \|\| \(local && local\.drive_sync === false\)\) && !contract\.drive_folder_id/.test(rd("../../src/app/api/desktop/drive/prepare/route.ts")), true);
  check("Photo+: đăng album luôn kiểu ảnh từ máy", /studioDriveAllowed\(auth\) \? stRow : \{ \.\.\.stRow, drive_sync: false \}/.test(rd("../../src/app/api/desktop/local/publish/route.ts")), true);
  check("không đồng bộ đè lên album hợp đồng đang có ảnh từ nguồn khác", /async function thumbSlotAlbum[\s\S]{0,500}count === 0 \? slot : mine/.test(rd("../../src/lib/local-album.ts")), true);
}
const srvLA = rd("../../src/lib/local-album.ts");
check("bản đồ ảnh máy: ghi trước, xoá phần thừa sau (không chớp ảnh dự phòng)", /async function replaceLocalMap[\s\S]{0,400}upsert[\s\S]{0,800}\.delete\(\)/.test(srvLA) && !/async function replaceLocalMap[^{]*\{\s*await db\.from\("album_local_photos"\)\.delete/.test(srvLA), true);
{
  const now = Date.parse("2026-12-08T10:00:00Z");
  check("báo đang tải: còn mới thì hiện", C.livePending({ pending: 120, pending_at: "2026-12-08T09:50:00Z" }, now), 120);
  check("báo đang tải: cũ quá 15 phút (app tắt) thì bỏ", C.livePending({ pending: 120, pending_at: "2026-12-08T09:40:00Z" }, now), 0);
  check("báo đang tải: không có / chưa có cột", [C.livePending(null, now), C.livePending({ pending: 0, pending_at: null }, now), C.livePending({}, now)], [0, 0, 0]);
  check("số ảnh còn lại: làm sạch", [C.cleanPending(-3), C.cleanPending(12.7), C.cleanPending("x"), C.cleanPending({ selection: 5, delivery: "a" })], [0, 12, 0, { selection: 5, delivery: 0 }]);
  check("số ảnh còn lại theo vai", [C.pendingOf({ selection: 5 }, "selection"), C.pendingOf({ selection: 5 }, "delivery"), C.pendingOf(7, "delivery")], [5, 0, 7]);
}
check("trang khách: đổi danh sách ảnh để sau khi đóng ảnh lớn", /if \(lbOpenRef\.current\) \{\s*liveDue\.current = true/.test(rd("../../src/app/a/[slug]/useCustomerAlbum.ts")), true);
const liveRt = rd("../../src/app/api/a/[slug]/live/route.ts");
check("route ảnh mới: album có mật khẩu cần vé", /password_hash && !verifyAlbumAccess/.test(liveRt), true);
check("Dừng giữa hai đợt cũng dừng hẳn", /localStop = true/.test(pjs) && /if \(localStop\) throw/.test(pjs), true);
check("dọn bộ nhớ đệm: không dọn khi đang chuẩn bị ảnh", /localCacheClear"\)\.onclick = async \(\) => \{\s*if \(localBusy\)/.test(pjs), true);
check("dọn bộ nhớ đệm chỉ xoá thư mục thumbs", /fn clear_cache[\s\S]{0,300}cache\.join\("thumbs"\)/.test(rd("../src-tauri/src/localsrv.rs")), true);

// ─── 1.4.9: đăng ảnh nhanh hơn · khởi động cùng máy · trang Google Drive ─────
const lsrv = rd("../src-tauri/src/localsrv.rs");
check("ảnh nhỏ: thu về 2048px một lần rồi lấy các cỡ nhỏ hơn", /img\.thumbnail\(THUMB_VIEW, THUMB_VIEW\)[\s\S]{0,200}drop\(_p\)/.test(lsrv), true);
check("số ô giải mã theo số nhân CPU (2–6)", /saturating_sub\(1\)\.clamp\(2, 6\)/.test(lsrv), true);
check("đợt sau xin phiên tải trước, đăng dần không chặn", /nextSessions = after\.length \? quiet\(askSessions\(after\)\)/.test(pjs) && /if \(publishing\) await publishing;/.test(pjs), true);
check("đăng dần ~20 giây/lượt", /function livePublisher\(fn, everyMs = 20_000/.test(rd("../ui/pro-core.js")), true);
const mainRs = rd("../src-tauri/src/main.rs");
check("khởi động cùng máy: mở ẩn khi có --hidden", /if !autostart::launched_hidden\(\) \{\s*show_main/.test(mainRs) && /"visible": false/.test(rd("../src-tauri/tauri.conf.json")), true);

await import(pathToFileURL(resolve(dir, "../ui/drive-core.js")).href);
const DC = globalThis.DriveCore;
const J = (...p) => p.filter(Boolean).join("\\");
const lm = DC.linkMap(
  [{ folderId: "F1", pathSegments: ["Cuoi", "Thang 12", "HD-07"], tree: [{ path: "Photo\\JPG Goc", id: "N1" }, { path: "Raw", id: "" }] }, { pathSegments: [] }],
  "D:\\Anh",
  { p1: { local: "E:\\KyYeu", driveId: "K1", folders: { "Lop 12A": "K2" } } },
  J
);
check("liên kết: cây hợp đồng + thư mục tự liên kết", Object.fromEntries(lm), {
  F1: "D:\\Anh\\Cuoi\\Thang 12\\HD-07", N1: "D:\\Anh\\Cuoi\\Thang 12\\HD-07\\Photo\\JPG Goc", K1: "E:\\KyYeu", K2: "E:\\KyYeu\\Lop 12A",
});
check("liên kết: chưa chọn thư mục gốc → chỉ thư mục tự liên kết", [...DC.linkMap([{ folderId: "F1", pathSegments: ["a"] }], "", {}, J).keys()], []);
const tNow = now;
const plan = DC.pairPlan([
  { rel: "Ngay 1/Sang", entries: [{ name: "c.jpg", size: 3, mtime_ms: 1 }] },
  { rel: "", entries: [
    { name: "a.jpg", size: 10, mtime_ms: 100 }, { name: "b.jpg", size: 5, mtime_ms: 100 }, { name: "Ngay 1", is_dir: true },
    { name: "mstudo-drive.json", size: 1, mtime_ms: 1 }, { name: "Thumbs.db", size: 1, mtime_ms: 1 }, { name: ".DS_Store", size: 1, mtime_ms: 1 },
    { name: "~tam.psd", size: 1, mtime_ms: 1 }, { name: "x.mstudo-part", size: 1, mtime_ms: 1 }, { name: "moi.jpg", size: 1, mtime_ms: tNow - 5_000 },
  ] },
  { rel: "Ngay 1", entries: [{ name: "Sang", is_dir: true }] },
], { folders: { "Ngay 1": "D1" }, uploaded: { "a.jpg": { size: 10, mtime: 100, id: "x" }, "b.jpg": { size: 4, mtime: 100, id: "y" } } }, tNow, 60_000);
check("đồng bộ liên kết: thư mục cần tạo (cha trước con)", plan.dirs, ["Ngay 1/Sang"]);
check("đồng bộ liên kết: chỉ file mới/đã sửa, bỏ file hệ thống + đang chép dở", plan.files.map((f) => f.key), ["b.jpg", "Ngay 1/Sang/c.jpg"]);
check("thư mục con bỏ thư mục ẩn", DC.subDirs([{ name: "A", is_dir: true }, { name: ".git", is_dir: true }, { name: "f", is_dir: false }]), ["A"]);
check("đường dẫn tương đối", [DC.parentRel("a/b/c"), DC.baseRel("a/b/c"), DC.parentRel("a"), DC.baseRel("a")], ["a/b", "c", "", "a"]);
check("cỡ file", [DC.fmtSize(0), DC.fmtSize(512), DC.fmtSize(1536), DC.fmtSize(25 * 1024 ** 2), DC.fmtSize(3.2 * 1024 ** 3)], ["", "512 B", "1.5 KB", "25 MB", "3.2 GB"]);
check("loại file", [{ folder: true }, { mime: "image/jpeg" }, { mime: "video/mp4" }, { mime: "application/pdf" }, { mime: "x/y" }].map(DC.kindOf), ["folder", "image", "video", "pdf", "file"]);
const djs = rd("../ui/drive.js");
check("Drive: chỉ gọi lệnh Rust có kiểm tra ID", /fn valid_id/.test(rd("../src-tauri/src/drive.rs")) && !/googleapis/.test(djs), true);
check("Drive: thư mục liên kết đi cùng lượt đồng bộ", /driveSyncRun\(list, manual, extra\)/.test(rd("../ui/app.js")) && /window\.drivePairJobs = /.test(djs), true);
check("Drive: thư mục liên kết được cấp quyền đọc", /window\.driveRoots = /.test(djs) && /window\.driveRoots \? window\.driveRoots\(\)/.test(rd("../ui/app.js")), true);
check("token Drive kèm thư mục gốc khi hỏi ?root=1", /searchParams\.get\("root"\) === "1"[\s\S]{0,120}ensureStudioRootFolder/.test(rd("../../src/app/api/desktop/drive/token/route.ts")), true);

console.log(fail === 0 ? "\nTất cả đạt." : `\n${fail} mục KHÔNG đạt.`);
process.exit(fail === 0 ? 0 : 1);
