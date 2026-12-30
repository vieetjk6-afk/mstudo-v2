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
check("một lượt đăng mỗi lúc: hợp đồng + album thư mục cùng qua hàng đợi", /const publishContract = \(c, manual\) => queue\.add\(/.test(pjs) && /const publishFolder = \(key, manual\) => queue\.add\(/.test(pjs), true);
check("chỉ hàng đợi gọi thẳng hàm đăng", [(pjs.match(/publishContractNow\(/g) || []).length, (pjs.match(/publishFolderNow\(/g) || []).length], [2, 2]);
check("tự đăng định kỳ nhường lượt đăng tay", /localBusy \|\| queue\.busy\(\) \|\|/.test(pjs) && (pjs.match(/if \(queue\.busy\(\)\) return;/g) || []).length === 2, true);
{
  const log = [], q = P.publishQueue(() => { throw new Error("vẽ hỏng"); });
  let live = 0, peak = 0;
  const job = (n, bad) => async () => {
    peak = Math.max(peak, ++live); log.push(n);
    await new Promise((r) => setTimeout(r, 5));
    live--; if (bad) throw new Error("lỗi " + n);
    return "xong " + n;
  };
  const warn = console.warn; console.warn = () => {};
  const a = q.add("a", "A", job("a", true)).catch((e) => e.message);
  const b = q.add("b", "B", job("b"));
  const c1 = q.add("c", "C", job("c")), c2 = q.add("c", "C", job("c2"));
  const d = q.add("d", "D", job("d"));
  check("hàng đợi: trạng thái", [q.state("a"), q.state("b"), q.state("z"), q.waiting(), q.busy()], ["run", "wait", "", 3, true]);
  check("hàng đợi: bỏ album đang chờ", [q.drop("d"), q.drop("a"), await d], [true, false, undefined]);
  let idleBetween = null;
  a.then(() => { idleBetween = !q.busy(); });
  check("hàng đợi: album lỗi không chặn album sau, vẽ hỏng không kẹt", [await a, await b, await c1, await c2], ["lỗi a", "xong b", "xong c", "xong c"]);
  await new Promise((r) => setTimeout(r, 1));
  check("hàng đợi: lần lượt từng album, không trùng", [log, peak, idleBetween, q.busy()], [["a", "b", "c"], 1, false, false]);
  console.warn = warn;
}
check("link album dùng tên miền của studio", /a\.slug \? `\$\{clientBase\(\)\}\//.test(pjs) && /studioHost: await getStudioHost\(db, auth\.ownerId\)/.test(rd("../../src/app/api/desktop/local/route.ts")), true);
check("đăng xong hiện nút sao chép link, album chưa có ảnh thì không", /"Sao chép link"/.test(pjs) && /f && f\.count \?/.test(pjs) && /\(a\.matched \?\? a\.count\) > 0/.test(pjs), true);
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
check("mở link web không qua explorer (địa chỉ có ?a=b sẽ mở nhầm thư mục Documents)", /return shell_open\(&target\)/.test(mainRs) && !/Command::new\("explorer"\)\s*\.arg\(&target\)/.test(mainRs), true);
{
  const src = (f) => rd("../../src/" + f);
  const gate = ["app/api/c/[token]/route.ts", "app/api/c/[token]/ke-hoach/route.ts", "app/api/cron/zalo/route.ts", "lib/contract-delivery.ts", "lib/vieetjk/lookup.ts"];
  check("album chưa có ảnh không tới khách", gate.filter((f) => !/albumsWithPhotos\(/.test(src(f))), []);
  const lib = src("lib/contract-extra-albums.ts");
  check("album thêm: kiểm chủ hợp đồng và chủ album", /c\.owner_id !== ownerId/.test(lib) && /al\.owner_id !== ownerId/.test(lib), true);
}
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

// ─── Tiếp tục khi rớt mạng · giới hạn tốc độ · giờ tải file lớn ────────────────
const at = (h, m) => new Date(2026, 0, 5, h, m);
check("khung giờ trong ngày", [DC.inWindow(at(9, 0), "08:00", "20:00"), DC.inWindow(at(21, 0), "08:00", "20:00"), DC.inWindow(at(20, 0), "08:00", "20:00")], [true, false, false]);
check("khung giờ qua đêm", [DC.inWindow(at(23, 0), "22:00", "06:00"), DC.inWindow(at(3, 0), "22:00", "06:00"), DC.inWindow(at(12, 0), "22:00", "06:00")], [true, true, false]);
check("khung giờ sai/trùng = cả ngày", [DC.inWindow(at(12, 0), "x", "06:00"), DC.inWindow(at(12, 0), "07:00", "07:00")], [true, true]);
const NET = { limitOn: true, limitMbps: 16, limitAllDay: false, limitFrom: "08:00", limitTo: "20:00", nightOn: true, bigMb: 100, nightFrom: "22:00", nightTo: "06:00" };
check("giới hạn tốc độ trong giờ làm", DC.netPolicy(NET, at(10, 0)), { limitBps: 2_000_000, deferAbove: 100 * 1024 * 1024 });
check("đêm: không giới hạn, file lớn được tải", DC.netPolicy(NET, at(23, 0)), { limitBps: 0, deferAbove: 0 });
check("tắt cả hai = không giới hạn gì", DC.netPolicy({ ...NET, limitOn: false, nightOn: false }, at(10, 0)), { limitBps: 0, deferAbove: 0 });
check("giới hạn cả ngày", DC.netPolicy({ ...NET, limitAllDay: true, nightOn: false }, at(23, 0)).limitBps, 2_000_000);
const driveRs = rd("../src-tauri/src/drive.rs");
check("tải lên lớn: lưu phiên resumable + dò lại vị trí", /upload-sessions\.json/.test(mainRs) && /bytes \*\//.test(mainRs), true);
check("tải về: nối tiếp file .mstudo-part bằng Range", /mstudo-part/.test(driveRs) && /bytes=\{have\}-/.test(driveRs), true);
check("tải lên đi qua bộ giới hạn tốc độ", /uplimit::wait\(/.test(mainRs) && /fn set_upload_limit/.test(mainRs), true);
check("hàng đợi Drive lưu qua lần mở app", /drvQueues/.test(djs) && /resumeQueue/.test(djs), true);
check("đồng bộ tự động hoãn file lớn ngoài giờ", /window\.deferBig\(p\.size/.test(rd("../ui/app.js")) && /window\.deferBig = /.test(djs), true);
check("ảnh thu nhỏ: ghi lại sau mỗi đợt (mất điện không làm lại)", /await saveKnown\(key, known\);\n        if \(localStop/.test(rd("../ui/pro.js")), true);
{
  const pro = rd("../ui/pro.js"), rs = rd("../src-tauri/src/main.rs");
  check("sổ ảnh nhỏ nằm ở IndexedDB, không bị đầy như localStorage", /indexedDB\.open\("mstudo-thumbs"/.test(pro) && !/saveThumbs|loadThumbs/.test(pro), true);
  check("không mở được thư mục → báo lỗi, không đăng danh sách rỗng", /if \(sc\.sub \|\| strict\) throw new Error/.test(pro), true);
  check("đợt hỏng không chặn đợt sau", /catch \(e\) \{ console\.warn\("chuẩn bị ảnh nhỏ", e\); part\.forEach/.test(pro) && /catch_unwind\(std::panic::AssertUnwindSafe\(\|\| work\(j/.test(rs), true);
  const T0 = 1e12, fx = (name, kind, extra) => ({ name, rel: name, path: "D:/" + name, kind, size: 1, mtime_ms: 1, ...extra });
  const sk = {};
  const got = P.publishFiles([{ dir: "d", role: "selection", files: [
    fx("cu.JPG", "photo"), fx("cu.NEF", "raw"), fx("chep.JPG", "photo", { mtime_ms: T0 - 5000 }), fx("xong.JPG", "photo", { mtime_ms: T0 - 5000, settled: true }),
    fx("saigio.JPG", "photo", { mtime_ms: T0 + 9e6 }), fx("le.NEF", "raw"), fx("dt.HEIC", "photo"), fx("a.xmp", "sidecar"),
  ] }], { thumbMode: true, now: T0, skips: sk }).map((f) => f.name);
  check("ảnh vừa chép xong / sai giờ vẫn lên, đang chép thì chờ", got, ["cu.JPG", "saigio.JPG", "xong.JPG"]);
  check("đếm ảnh không lên theo lý do", sk, { fresh: 1, type: 1, raw: 1 });
  check("câu báo ảnh không lên", [P.skipNote({}), /1 ảnh đang chép dở.*2 ảnh chỉ có file RAW/.test(P.skipNote({ fresh: 1, raw: 2 }))], ["", true]);
  // Đổi tên / đổi ổ: vẫn là ảnh cũ (giữ id ảnh nhỏ = giữ lượt chọn của khách).
  const sc = [{ dir: "_anh", role: "selection", abs: "D:/A" }];
  const F = (id, size, mtime, section = null, role = "selection") => ({ local_id: "_anh/" + id, role, size, mtime, section });
  const kn = { "_anh/a/1.JPG": { id: "T1", size: 10, mtime: 1e6, section: "a" }, "_anh/a/2.JPG": { id: "T2", size: 20, mtime: 2e6, section: "a" } };
  const idsOf = (r) => Object.fromEntries(Object.entries(r.known).map(([k, v]) => [k, v.id]));
  const ren = P.matchKnown(kn, [F("b/1.JPG", 10, 1e6, "b"), F("b/2.JPG", 20, 2e6, "b")], sc, false);
  check("đổi tên thư mục con → giữ ảnh cũ, sang mục mới", [idsOf(ren), ren.known["_anh/b/1.JPG"].section, ren.lost], [{ "_anh/b/1.JPG": "T1", "_anh/b/2.JPG": "T2" }, "b", {}]);
  check("đổi tên file → giữ ảnh cũ", idsOf(P.matchKnown(kn, [F("a/x.JPG", 10, 1e6, "a"), F("a/2.JPG", 20, 2e6, "a")], sc, false)), { "_anh/a/2.JPG": "T2", "_anh/a/x.JPG": "T1" });
  const usb = [F("a/1.JPG", 10, 1e6 + 1500, "a"), F("a/2.JPG", 20, 2e6 + 7 * 3600e3, "a")];
  check("đổi ổ (giờ lệch 2 giây / tròn giờ) → không tải lại", P.thumbsNeeded(usb, P.matchKnown(kn, usb, sc, false).known).length, 0);
  const cp = [F("a/1.JPG", 10, 9e9, "a"), F("a/2.JPG", 21, 9e9, "a")];
  check("vừa đổi thư mục, giờ sửa mất → theo tên + cỡ; khác cỡ thì tải lại", P.thumbsNeeded(cp, P.matchKnown(kn, cp, sc, true).known).map((f) => f.local_id), ["_anh/a/2.JPG"]);
  check("sửa ảnh tại chỗ → vẫn tải lại", P.thumbsNeeded([F("a/1.JPG", 10, 5e6, "a")], P.matchKnown(kn, [F("a/1.JPG", 10, 5e6, "a")], sc, false).known).length, 1);
  const wr = P.matchKnown(kn, [F("z/9.JPG", 99, 9e9)], sc, true);
  check("chọn nhầm thư mục / thư mục trống → báo mất ảnh cũ", [wr.lost, P.matchKnown(kn, [], sc, false).lost, P.matchKnown({}, [F("z/9.JPG", 99, 9e9)], sc, true).lost], [{ selection: 2 }, { selection: 2 }, {}]);
  const two = [F("p/1.JPG", 10, 1e6), F("q/1.JPG", 10, 1e6)];
  check("hai file trùng hệt → không đoán", idsOf(P.matchKnown({ "_anh/a/1.JPG": kn["_anh/a/1.JPG"] }, two, sc, false)), {});
  check("ảnh chọn không lấn sang ảnh giao", idsOf(P.matchKnown({ "_chon/1.JPG": { id: "T1", size: 10, mtime: 1e6 } }, [{ local_id: "_giao/1.JPG", role: "delivery", size: 10, mtime: 1e6 }], [{ dir: "_chon", role: "selection" }, { dir: "_giao", role: "delivery" }], false)), {});
  const la = rd("../../src/lib/local-album.ts");
  check("máy chủ: đổi mục thì chuyển file Drive, web không đồng bộ đè album máy", /after\(\(\) => moveThumbs/.test(la) && /isLocalPhotoAlbum/.test(rd("../../src/app/api/albums/[id]/sync/route.ts")) && /fallback === "thumb"/.test(rd("../../src/lib/album-sync.ts")), true);
  check("lý do ảnh chưa tải lên được", ["storageQuotaExceeded", "userRateLimitExceeded", "drive HTTP 403", "error sending request", "Format error decoding Jpeg"].map((e) => P.uploadWhy(e).slice(0, 12)), ["Google Drive", "Google đang ", "Drive của ms", "lỗi mạng khi", "file ảnh hỏn"]);
  check("album đăng dở: mở lại app làm tiếp như bấm tay", /publishContract\(c, !!cfg\.local\.unfinished\["c:" \+ c\.id\]\)/.test(pro), true);
  check("còn ảnh chưa tải được → chưa chốt chữ ký", /sig: again\.again \? "" : sig/.test(pro) && /sig: retry \|\| again\.again \? "" : sig/.test(pro), true);
}

// ─── Khách chọn xong → gom ảnh cho thợ chỉnh ──────────────────────────────────
await import(pathToFileURL(resolve(dir, "../ui/tools-core.js")).href);
const TC = globalThis.ToolsCore;
check("gom ảnh: bỏ thư mục trùng / nằm trong thư mục khác", TC.outerRoots(["D:/HD", "D:\\HD\\Photo", "d:/hd/", "E:/X", null, "D:/HD2"]), ["D:/HD", "E:/X", "D:/HD2"]);
check("gom ảnh: không gom lại bản trong “Khach Chon”", [TC.inPickDir("D:\\HD\\Khach Chon\\a.jpg"), TC.inPickDir("D:/HD/khach chon/a.jpg"), TC.inPickDir("D:/HD/Khach Chon 2/a.jpg")], [true, true, false]);
const PA = [{ id: "a", doneAt: "t1" }, { id: "b", doneAt: "t2" }, { id: "c", doneAt: "t3" }];
check("báo khách chọn xong: chỉ album mới / chọn lại", TC.picksFresh(PA, { a: "t1", b: "t0" }, false).map((a) => a.id), ["b", "c"]);
check("báo khách chọn xong: lần đầu không báo dồn", TC.picksFresh(PA, {}, true), []);
check("API album chọn xong kèm hợp đồng", /searchParams\.get\("done"\) === "1"[\s\S]{0,600}selection_done_at[\s\S]{0,900}selection_album_id/.test(rd("../../src/app/api/desktop/albums/route.ts")), true);
check("album trên máy bỏ thư mục Khach Chon", /isPickCopy\(f\.path, sc\.abs\)/.test(rd("../ui/pro.js")), true);

// ─── Cài đặt nhanh album ──────────────────────────────────────────────────────
const AL = { id: "a", title: "Show", delivery: false, published: true, selectionLimit: 30, download: true, canWatermark: true, watermark: false, watermarkText: "Studio A", hasPassword: true };
const FM = { title: "Show", limit: "30", download: true, published: true, watermark: false, watermarkText: "Studio A", password: "", removePassword: false };
const df = (f, a) => globalThis.ProCore.settingsDiff({ ...AL, ...a }, { ...FM, ...f });
check("cài đặt nhanh: không đổi → không gửi gì", df({}), null);
check("cài đặt nhanh: chỉ gửi mục vừa đổi", df({ download: false, title: " Show 2 " }), { title: "Show 2", download: false });
check("cài đặt nhanh: bỏ giới hạn số ảnh", [df({ limit: "" }), df({ limit: "0" })], [{ selectionLimit: null }, { selectionLimit: null }]);
check("cài đặt nhanh: nhập sai thì báo", [df({ limit: "ba" }), df({ limit: "-1" }), df({ title: " " }), df({ password: "x".repeat(73) })].map((r) => !!r.error), [true, true, true, true]);
check("cài đặt nhanh: bật watermark ghi luôn chữ gợi ý", df({ watermark: true }), { watermark: true, watermarkText: "Studio A" });
check("cài đặt nhanh: gói không có watermark thì không gửi", df({ watermark: true }, { canWatermark: false }), null);
check("cài đặt nhanh: mật khẩu đặt / gỡ", [df({ password: " 1234 " }), df({ password: "1234", removePassword: true }), df({ removePassword: true }, { hasPassword: false })], [{ password: "1234" }, { password: null }, null]);
check("cài đặt nhanh: album giao khách không có hạn mức chọn", df({ limit: undefined }, { delivery: true, selectionLimit: 30 }), null);
const { quickSettingsPatch: QP } = await import("../../src/lib/album-quick-settings.ts");
const cap = { delivery: false, canWatermark: true };
check("máy chủ: đổi đúng cột, bỏ qua trường lạ", QP({ id: "x", owner_id: "hack", slug: "y", selectionLimit: 20, download: false, published: false }, cap), { patch: { selection_limit: 20, download_enabled: false, status: "draft" } });
check("máy chủ: watermark theo giai đoạn", [QP({ watermark: true }, cap), QP({ watermark: true }, { ...cap, delivery: true })], [{ patch: { watermark_enabled: true } }, { patch: { watermark_delivery: true } }]);
check("máy chủ: gói không có watermark → chặn bật, vẫn tắt được", [QP({ watermark: true }, { ...cap, canWatermark: false }), QP({ watermark: false }, { ...cap, canWatermark: false })], [{ error: "plan_watermark" }, { patch: { watermark_enabled: false } }]);
check("máy chủ: chặn dữ liệu sai", [{ title: "" }, { selectionLimit: -1 }, { selectionLimit: "5" }, { download: "có" }, { password: "" }, { password: 5 }, { password: "ă".repeat(40) }].map((b) => QP(b, cap).error), ["bad_title", "bad_limit", "bad_limit", "bad_request", "bad_password", "bad_password", "bad_password"]);
check("máy chủ: gỡ mật khẩu phải nói rõ (null), không gửi thì giữ", [QP({ password: null }, cap), "password" in QP({ title: "A" }, cap)], [{ patch: {}, password: null }, false]);
const setRoute = rd("../../src/app/api/desktop/albums/settings/route.ts");
check("máy chủ: mọi truy vấn album / hợp đồng lọc theo chủ studio", [...setRoute.matchAll(/from\("(albums|studio_contracts)"\)[^;]*;/g)].map((m) => m[0].includes('.eq("owner_id"')), [true, true, true]);

// ─── Loại file khách xem trong album lấy từ máy ───────────────────────────────
const PC = globalThis.ProCore;
const mixDir = [{ dir: "_anh", role: "selection", rootName: "Show", files: [["a.JPG", "photo"], ["a.NEF", "raw"], ["b.png", "photo"], ["c.heic", "photo"], ["d.mp4", "video"], ["a.xmp", "sidecar"]].map(([name, kind]) => ({ name, rel: name, path: name, kind, size: 1, mtime_ms: 1 })) }];
const kindsOut = (kinds) => PC.publishFiles(mixDir, { thumbMode: true, kinds, now: 1e9 }).map((f) => f.name);
check("album từ máy: mặc định chỉ JPG", [kindsOut(undefined), kindsOut("la")], [["a.JPG", "b.png"], ["a.JPG", "b.png"]]);
check("album từ máy: chỉ RAW / cả hai", [kindsOut("raw"), kindsOut("both")], [["a.NEF"], ["a.JPG", "a.NEF", "b.png"]]);
check("máy chủ ảnh đọc ảnh nhúng trong RAW, không gửi RAW làm ảnh xem", /extract_raw_jpeg\(path\)/.test(rd("../src-tauri/src/localsrv.rs")) && /Err\(_\) if is_raw\(&name\) => plain\(404/.test(rd("../src-tauri/src/localsrv.rs")) && /media::Kind::Photo \| media::Kind::Raw/.test(mainRs), true);
const rawExts = /RAW_EXTS: &\[&str\] = &\[([\s\S]*?)\];/.exec(rd("../src-tauri/src/media.rs"))[1].match(/[a-z0-9]+/g);
const webRaw = /const RAW_FILE = \/(.*)\/i;/.exec(rd("../../src/app/a/[slug]/LocalAlbumImg.tsx"))[1];
check("trang khách nhận đủ đuôi RAW của app", rawExts.filter((e) => !new RegExp(webRaw, "i").test("x." + e)), []);
check("tự đăng: hợp đồng chưa có album thì không tải ảnh nhỏ", /!manual && plan\.autoAlbum === false && !hadAlbums/.test(rd("../ui/pro.js")), true);

// ─── Ổ cứng: cảnh báo + dọn an toàn ───────────────────────────────────────────
const NOW = Date.parse("2026-12-09");
check("dọn: chỉ HĐ hoàn thành quá hạn, ngày hỏng thì giữ", DC.cleanCandidates([
  { id: 1, status: "completed", event_date: "2026-03-01" }, { id: 2, status: "completed", event_date: "2026-11-01" },
  { id: 3, status: "in_progress", event_date: "2025-01-01" }, { id: 4, status: "completed", event_date: "x" },
  { id: 5, status: "completed", updated_at: "2025-05-05T00:00:00Z" },
], NOW, 6).map((c) => c.id), [1, 5]);
const V = DC.verifyOnDrive([
  { name: "a.jpg", size: 10, mtime_ms: 1 }, { name: "b.jpg", size: 20, mtime_ms: 1 }, { name: "c.jpg", size: 30, mtime_ms: 1 },
  { name: "d.jpg", size: 40, mtime_ms: 2 }, { name: "Sub", is_dir: true }, { name: "mstudo-drive.json", size: 5 }, { name: "z.jpg", size: 0 },
], [{ id: "A", name: "khac-ten.jpg", size: 10 }, { id: "B", name: "b.jpg", size: 20 }, { id: "C", name: "c.jpg", size: 31 }, { id: "D", name: "d.jpg", size: 40 }],
{ "P/a.jpg": { id: "A", size: 10, mtime: 1 }, "P/d.jpg": { id: "D", size: 40, mtime: 1 } }, "P");
check("dọn: chỉ file có thật trên Drive (id hoặc tên + cỡ)", [V.ok.map((f) => f.name), V.keep.map((f) => f.name)], [["a.jpg", "b.jpg", "d.jpg"], ["c.jpg"]]);
check("ổ sắp đầy", [DC.lowDisk({ free: 20 * 1024 ** 3, total: 1e13 }, 50), DC.lowDisk({ free: 200 * 1024 ** 3, total: 1e13 }, 50), DC.lowDisk({ free: 60 * 1024 ** 3, total: 1024 ** 4 }, 100), DC.lowDisk(null, 50)], [true, false, true, false]);
check("dọn: bỏ thư mục loại trừ + album lấy ảnh từ máy, gõ XOA mới xoá", /node\.excluded \|\| !node\.id/.test(djs) && /linkMode === "local"/.test(djs) && /x\[oó\]a/.test(djs), true);
check("lệnh dung lượng ổ có kiểm tra đường dẫn", /fn disk_space\(path: String\)[\s\S]{0,120}path_allowed/.test(mainRs), true);

// ─── Thư mục liên kết: kéo file mới từ Drive về máy ───────────────────────────
const PP = DC.pullPlan([
  { rel: "", items: [{ id: "K2", name: "Lop B", folder: true }, { id: "Fb", name: "bia.jpg", size: 100 }, { id: "Fm", name: "moi.jpg", size: 300 },
    { id: "Fk", name: "khac.jpg", size: 9 }, { id: "Fu", name: "da-tai-len.jpg", size: 5 }, { id: "Fp", name: "da-xoa.jpg", size: 5 }, { id: "Fq", name: "dang-tai.jpg", size: 5 },
    { id: "Fd", name: "Ghi chu", mime: "application/vnd.google-apps.document", size: 0 }, { id: "Fx", name: "a:b.jpg", size: 1 }] },
  { rel: "Lop B", items: [{ id: "K3", name: "Sau", folder: true }] },
  { rel: "Lop B/Sau", items: [{ id: "Fy", name: "y.jpg", size: 50 }] },
], [{ rel: "", entries: [{ name: "bia.jpg", size: 100, mtime_ms: 7 }, { name: "khac.jpg", size: 10, mtime_ms: 7 }] }],
{ folders: { "Lop B": "K2" }, uploaded: { "x.jpg": { id: "Fu", size: 5, mtime: 1 } }, pulled: { Fp: 1 } }, ["Fq"]);
check("kéo về: thư mục Drive mới ghi vào manifest", PP.map, { "Lop B/Sau": "K3" });
check("kéo về: file có sẵn cùng cỡ → ghi nhận, không tải lại", PP.adopt, [{ key: "bia.jpg", id: "Fb", size: 100, mtime: 7 }]);
check("kéo về: chỉ file mới (bỏ đã tải lên / đã xoá / đang tải / Google Docs / tên lỗi / trùng tên khác cỡ)", PP.get.map((g) => g.key), ["moi.jpg", "Lop B/Sau/y.jpg"]);
check("kéo về: tạo thư mục trên máy cha trước con", PP.mkdirs, ["Lop B", "Lop B/Sau"]);
check("kéo về: tải qua hàng đợi lưu lại + ghi nhận để không tải ngược lên", /pull: true/.test(djs) && /addAdopt\(/.test(djs) && /man\.pulled\[a\.id\] = 1/.test(djs), true);

// ─── Tình trạng máy studio trên web + báo khi máy tắt lâu ─────────────────────
const SM = await import(pathToFileURL(resolve(dir, "../../src/lib/studio-machine-core.ts")).href);
const cs = SM.cleanStatus({ version: "1.4.9", tunnel: "connected", served: 12.7, uptimeS: -5, albums: "3", syncAt: "2026-12-09T01:00:00Z", queue: 4, diskFree: 9e12, diskTotal: 1e12, evil: "<x>" });
check("tình trạng máy: làm sạch dữ liệu app gửi", cs, { version: "1.4.9", tunnel: "connected", served: 12, uptimeS: 0, albums: 3, syncAt: "2026-12-09T01:00:00.000Z", queue: 4, diskFree: 1e12, diskTotal: 1e12 });
check("tình trạng máy: giá trị lạ → mặc định", SM.cleanStatus({ version: "1.4.9; drop", tunnel: "x", syncAt: "nope" }), { version: null, tunnel: "off", served: 0, uptimeS: 0, albums: 0, syncAt: null, queue: 0, diskFree: null, diskTotal: null });
const T0 = Date.parse("2026-12-09T10:00:00Z"), ago = (m) => new Date(T0 - m * 60_000).toISOString();
check("máy bật / tắt theo lần gửi cuối", [SM.isOnline(ago(5), T0), SM.isOnline(ago(13), T0), SM.isOnline(null, T0)], [true, false, false]);
const R = (o) => ({ device_id: "d", status_at: ago(150), offline_alerted_at: null, offline_alert_hours: 2, ...o });
check("báo máy tắt: quá số giờ cài, mỗi đợt một lần", [
  SM.shouldAlertOffline(R({}), T0), SM.shouldAlertOffline(R({ status_at: ago(60) }), T0), SM.shouldAlertOffline(R({ offline_alerted_at: ago(10) }), T0),
  SM.shouldAlertOffline(R({ offline_alert_hours: 0 }), T0), SM.shouldAlertOffline(R({ status_at: null }), T0), SM.shouldAlertOffline(R({ device_id: null }), T0),
], [true, false, false, false, false, false]);
check("báo máy tắt: khách mở album thì báo sau 15 phút", [SM.shouldAlertOffline(R({ status_at: ago(20) }), T0, true), SM.shouldAlertOffline(R({ status_at: ago(8) }), T0, true)], [true, false]);
check("khoảng máy tắt", [SM.offlineFor(30_000), SM.offlineFor(45 * 60_000), SM.offlineFor(200 * 60_000), SM.offlineFor(3 * 86_400_000)], ["1 phút", "45 phút", "3 giờ 20 phút", "3 ngày"]);
const stRoute = rd("../../src/app/api/desktop/local/status/route.ts");
check("chỉ máy chính được gửi tình trạng", /auth\.via !== "device"/.test(stRoute) && /row\.device_id !== auth\.deviceId/.test(stRoute), true);
check("báo máy tắt chỉ một lần (ghi có điều kiện)", /\.is\("offline_alerted_at", null\)[\s\S]{0,80}\.select\(/.test(rd("../../src/lib/studio-machine.ts")), true);
check("cron báo máy tắt có lịch", /"\/api\/cron\/studio-machine"/.test(rd("../../vercel.json")), true);
check("app máy chính gửi tình trạng 5 phút/lần", /\/api\/desktop\/local\/status/.test(rd("../ui/pro.js")) && /setInterval\(reportStatus, 5 \* 60_000\)/.test(rd("../ui/pro.js")), true);

// ─── JPG / RAW chung một thư mục: tự phân loại ────────────────────────────────
check("phân loại file", ["a.JPG", "b.cr3", "b.xmp", "c.NEF", "d.heic", "e.mp4", "f.pdf", "g"].map(DC.fileClass), ["jpg", "raw", "raw", "raw", "jpg", "other", "other", "other"]);
const KN = ["a.jpg", "a.cr3", "a.xmp", "v.mp4"];
check("tải lên Drive: chỉ JPG / chỉ RAW / cả hai (video luôn tải)", ["jpg", "raw", "both"].map((m) => KN.filter((n) => DC.syncKindOk(n, m))), [["a.jpg", "v.mp4"], ["a.cr3", "a.xmp", "v.mp4"], KN]);
check("đồng bộ hợp đồng lọc theo loại file", /syncKindOk\(e\.name, cfg\.driveKinds \|\| "jpg"\)/.test(rd("../ui/app.js")), true);
const DW = await import(pathToFileURL(resolve(dir, "../../src/lib/drive-walk.ts")).href);
const mix = [{ name: "IMG_1.JPG", mimeType: "image/jpeg" }, { name: "IMG_1.CR3", mimeType: "image/x-canon-cr3" }, { name: "IMG_2.NEF", mimeType: "application/octet-stream" }, { name: "clip.mp4", mimeType: "video/mp4" }];
check("album: thư mục có JPG + RAW → chỉ JPG (và video)", DW.albumMedia(mix).map((f) => f.name), ["IMG_1.JPG", "clip.mp4"]);
check("album: thư mục toàn RAW → giữ RAW", DW.albumMedia([mix[1], mix[2], mix[3]]).map((f) => f.name), ["IMG_1.CR3", "IMG_2.NEF", "clip.mp4"]);
check("album từ Drive lọc RAW ở resolveSource", (rd("../../src/lib/drive-server.ts").match(/albumMedia\(/g) || []).length >= 3, true);

const ptree = [{ rel: "", entries: [{ name: "A.JPG", size: 5, mtime_ms: 1 }, { name: "A.CR3", size: 9, mtime_ms: 1 }, { name: "A.xmp", size: 1, mtime_ms: 1 }, { name: "v.mp4", size: 3, mtime_ms: 1 }] }];
check("thư mục liên kết / tải thư mục lên theo loại file", ["jpg", "raw", "both", undefined].map((k) => DC.pairPlan(ptree, {}, 1e13, 0, k).files.map((f) => f.name)),
  [["A.JPG", "v.mp4"], ["A.CR3", "A.xmp", "v.mp4"], ["A.JPG", "A.CR3", "A.xmp", "v.mp4"], ["A.JPG", "A.CR3", "A.xmp", "v.mp4"]]);
check("thư mục liên kết dùng tuỳ chọn loại file", (djs.match(/pairPlan\(tree, .*cfg\.driveKinds\)/g) || []).length, 2);
check("trang Album từ máy studio có chọn loại ảnh (chung cfg.driveKinds)", /id="localKinds"/.test(rd("../ui/index.html")) && /#driveKinds button, #localKinds button/.test(djs), true);
const mixLocal = P.publishFiles([{ dir: "JPG Goc", role: "selection", files: [
  { name: "A.JPG", rel: "A.JPG", kind: "photo", size: 1, mtime_ms: 1, path: "x/A.JPG" }, { name: "A.CR3", rel: "A.CR3", kind: "raw", size: 1, mtime_ms: 1, path: "x/A.CR3" },
  { name: "A.xmp", rel: "A.xmp", kind: "sidecar", size: 1, mtime_ms: 1, path: "x/A.xmp" }] }], { now: 1e13 });
check("album lấy ảnh thẳng từ máy: JPG + RAW chung thư mục → chỉ JPG", mixLocal.map((f) => f.name), ["A.JPG"]);

console.log(fail === 0 ? "\nTất cả đạt." : `\n${fail} mục KHÔNG đạt.`);
process.exit(fail === 0 ? 0 : 1);
