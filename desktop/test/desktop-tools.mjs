/* Kiểm thử phần TÍNH TOÁN của công cụ ảnh trong MStudo Desktop (ui/tools-core.js):
 * thư mục theo ngày chụp (không dấu), tách JPG/RAW/Video, bỏ file đã chép, sao
 * lưu cùng cấu trúc, gợi ý hợp đồng cùng ngày, ghép tên ảnh khách chọn (cùng
 * luật với web), xuất JPG từ RAW.
 *
 * Và vài chốt an toàn ở phần Rust (đọc NGUỒN, không biên dịch).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dir = import.meta.dirname;
await import(pathToFileURL(resolve(dir, "../ui/tools-core.js")).href);
const T = globalThis.ToolsCore;

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

/* ── Đường dẫn ──────────────────────────────────────────────────────────── */
check("ghép đường dẫn Windows", T.joinPath("\\", "D:\\Anh\\", "2026", "Thang 12"), "D:\\Anh\\2026\\Thang 12");
check("ghép đường dẫn macOS", T.joinPath("/", "/Volumes/Data/Anh", "2026/", "Photo"), "/Volumes/Data/Anh/2026/Photo");
check("thư mục cha của tên trơn là rỗng", T.dirName("IMG_1.CR3"), "");
check("thư mục cha", T.dirName("A/B/IMG_1.CR3"), "A/B");

/* ── Thư mục theo ngày (đã chốt: không dấu) ─────────────────────────────── */
check("thư mục ngày 06/12/2026", T.dateFolder("2026-12-06"), ["2026", "Thang 12", "Ngay 06-12"]);
check("tháng một chữ số không có số 0", T.dateFolder("2027-01-09"), ["2027", "Thang 1", "Ngay 09-01"]);
check("JPG và RAW tách riêng, xmp theo RAW", [T.kindFolder("photo"), T.kindFolder("raw"), T.kindFolder("sidecar"), T.kindFolder("video")],
  [["Photo", "JPG"], ["Photo", "RAW"], ["Photo", "RAW"], ["Video"]]);

/* ── Ngày chụp: EXIF trước, không có thì giờ sửa file theo giờ máy ──────── */
check("ngày chụp từ EXIF", T.shotDate({ taken: "2026-12-05 23:59:00", mtime_ms: Date.UTC(2026, 11, 6, 12) }), "2026-12-05");
const local = new Date(2026, 11, 6, 0, 30); // 0h30 giờ máy
check("không EXIF → ngày sửa file theo giờ máy", T.shotDate({ mtime_ms: local.getTime() }), "2026-12-06");

/* ── Gom thẻ nhớ theo ngày, bỏ file đã chép ─────────────────────────────── */
const card = [
  { path: "E:\\DCIM\\100\\A.JPG", rel: "DCIM/100/A.JPG", name: "A.JPG", size: 10, mtime_ms: 1, kind: "photo", taken: "2026-12-06 10:00:00" },
  { path: "E:\\DCIM\\100\\A.CR3", rel: "DCIM/100/A.CR3", name: "A.CR3", size: 30, mtime_ms: 1, kind: "raw", taken: "2026-12-06 10:00:00" },
  { path: "E:\\DCIM\\100\\B.CR3", rel: "DCIM/100/B.CR3", name: "B.CR3", size: 30, mtime_ms: 2, kind: "raw", taken: "2026-12-01 08:00:00" },
  { path: "E:\\DCIM\\100\\C.MP4", rel: "DCIM/100/C.MP4", name: "C.MP4", size: 99, mtime_ms: new Date(2026, 11, 6, 9).getTime(), kind: "video", taken: null },
  { path: "E:\\PRIVATE\\M4ROOT\\THMBNL\\C0001T01.JPG", rel: "PRIVATE/M4ROOT/THMBNL/C0001T01.JPG", name: "C0001T01.JPG", size: 1, mtime_ms: 1, kind: "photo" },
];
const kept = T.cardFilter(card);
check("bỏ ảnh thu nhỏ video của Sony (THMBNL)", kept.length, 4);
const imported = new Set([T.importKey(card[2])]);
const { groups, skipped } = T.groupCard(kept, imported);
check("file đã chép lần trước bị bỏ", skipped, 1);
check("gom theo ngày, mới trước", groups.map((g) => [g.date, g.photos, g.raws, g.videos]), [["2026-12-06", 1, 1, 1]]);

const g2 = T.groupCard(kept, new Set()).groups;
check("có ảnh ngày cũ → 2 nhóm", g2.map((g) => g.date), ["2026-12-06", "2026-12-01"]);

const jobs = T.cardJobs(g2, { sep: "\\", root: "D:\\Anh", mode: "default" });
check("đích mặc định theo cây năm/tháng/ngày", jobs.map((j) => j.dst_dir), [
  "D:\\Anh\\2026\\Thang 12\\Ngay 06-12\\Photo\\JPG",
  "D:\\Anh\\2026\\Thang 12\\Ngay 06-12\\Photo\\RAW",
  "D:\\Anh\\2026\\Thang 12\\Ngay 06-12\\Video",
  "D:\\Anh\\2026\\Thang 12\\Ngay 01-12\\Photo\\RAW",
]);
const custom = T.cardJobs(g2, { sep: "/", root: "/Users/a/Show", mode: "custom" });
check("thư mục tự chọn + nhiều ngày → thêm thư mục Ngay", custom[0].dst_dir, "/Users/a/Show/Ngay 06-12/Photo/JPG");
const custom1 = T.cardJobs([g2[0]], { sep: "/", root: "/Users/a/Show", mode: "custom" });
check("thư mục tự chọn + một ngày → chép thẳng", custom1[0].dst_dir, "/Users/a/Show/Photo/JPG");
check("bản sao lưu giữ nguyên cấu trúc, đổi gốc", T.rebaseJobs(jobs.slice(0, 1), "D:\\Anh", "F:\\SaoLuu", "\\")[0].dst_dir,
  "F:\\SaoLuu\\2026\\Thang 12\\Ngay 06-12\\Photo\\JPG");

/* ── Gợi ý hợp đồng ─────────────────────────────────────────────────────── */
const contracts = [
  { id: "1", code: "HD-1", event_date: "2026-12-06", status: "approved" },
  { id: "2", code: "HD-2", event_date: "2026-12-06", status: "cancelled" },
  { id: "3", code: "HD-3", event_date: "2026-12-07", status: "approved" },
];
check("hợp đồng chụp cùng ngày (bỏ hợp đồng huỷ)", T.contractsOnDates(contracts, ["2026-12-06"]).map((c) => c.code), ["HD-1"]);
check("đích trong cây hợp đồng", T.contractTargets([
  { path: "Photo/JPG Goc", role: "selection", excluded: false },
  { path: "Photo/Raw", role: null, excluded: true },
  { path: "Photo/File ChinhSua", role: "delivery", excluded: false },
  { path: "Video/Video Goc", role: null, excluded: true },
  { path: "Video/Video HoanThien", role: "delivery", excluded: false },
]), { photo: "Photo/JPG Goc", raw: "Photo/Raw", video: "Video/Video Goc" });

/* ── Lọc ảnh theo tên — CÙNG luật ghép với web ──────────────────────────── */
const web = readFileSync(resolve(dir, "../../src/lib/face-people.ts"), "utf8");
check("luật ghép tên giống hệt web (matchKey)", web.includes('return name.replace(/\\.[^./\\\\]+$/, "").trim().toLowerCase();'), true);
check("ghép tên bỏ đuôi + không phân biệt hoa thường", T.matchKey(" IMG_0012.JPG "), "img_0012");
check("tách danh sách dán vào", T.parseNames("IMG_1, IMG_2\nIMG_3.jpg;\t IMG_4 "), ["IMG_1", "IMG_2", "IMG_3.jpg", "IMG_4"]);
const folder = [
  { name: "IMG_1.JPG", kind: "photo", path: "a" },
  { name: "IMG_1.CR3", kind: "raw", path: "b" },
  { name: "IMG_1.xmp", kind: "sidecar", path: "c" },
  { name: "IMG_2.JPG", kind: "photo", path: "d" },
  { name: "IMG_9.JPG", kind: "photo", path: "e" },
];
const m1 = T.matchNames(folder, ["img_1", "IMG_2.jpg", "IMG_404"]);
check("chép cả JPG + RAW + xmp của ảnh khách chọn", m1.picked.map((f) => f.path), ["a", "b", "c", "d"]);
check("báo tên không tìm thấy", m1.missing, ["IMG_404"]);
check("đếm tên khớp", [m1.matched, m1.wanted], [2, 3]);
const m2 = T.matchNames(folder, ["IMG_1"], { xmp: false, kinds: { photo: true, raw: false, video: true } });
check("tuỳ chọn bỏ xmp + bỏ RAW", m2.picked.map((f) => f.path), ["a"]);

/* ── Chép ảnh khách chọn (chọn thư mục + loại file) ─────────────────────── */
const pf = [
  { path: "D:/A/1.JPG", name: "1.JPG", kind: "photo" }, { path: "D:/A/1.NEF", name: "1.NEF", kind: "raw" }, { path: "D:/A/1.xmp", name: "1.xmp", kind: "sidecar" },
  { path: "D:/A/2.JPG", name: "2.JPG", kind: "photo" }, { path: "D:/A/3.NEF", name: "3.NEF", kind: "raw" }, { path: "D:/A/9.JPG", name: "9.JPG", kind: "photo" },
];
const pn = ["1.JPG", "2.JPG", "3.JPG", "4.JPG"];
const plan = (k) => { const p = T.pickPlan(pf, pn, k); return [p.picked.map((f) => f.name), p.photos, p.raws, p.matched, p.lacking, p.missing]; };
check("chép cả hai: JPG + RAW + xmp", plan("both"), [["1.JPG", "1.NEF", "1.xmp", "2.JPG", "3.NEF"], 2, 2, 3, [], ["4.JPG"]]);
check("chỉ JPG: không RAW, không xmp; báo ảnh chỉ có RAW", plan("jpg"), [["1.JPG", "2.JPG"], 2, 0, 2, ["3.JPG"], ["4.JPG"]]);
check("chỉ RAW: kèm xmp; báo ảnh chỉ có JPG", plan("raw"), [["1.NEF", "1.xmp", "3.NEF"], 0, 2, 2, ["2.JPG"], ["4.JPG"]]);
check("bản chép không tính là ảnh gốc", [
  T.isPickCopy("D:\\A\\Khach Chon\\1.JPG", "D:/A", []), T.isPickCopy("D:/A/Chinh/1.JPG", "D:/A", ["D:\\A\\Chinh"]),
  T.isPickCopy("D:/A/1.JPG", "D:/A", ["D:/A/Chinh"]), T.isPickCopy("D:/A/Chinh 2/1.JPG", "D:/A", ["D:/A/Chinh"]),
], [true, true, false, false]);
check("chọn chính thư mục bản chép làm album → vẫn lấy ảnh", [T.isPickCopy("D:/A/Khach Chon/1.JPG", "D:/A/Khach Chon", []), T.isPickCopy("D:/A/Chinh/1.JPG", "D:/A/Chinh", ["D:/A/Chinh"])], [false, false]);
check("chỗ chép: trùng ảnh gốc / thư mục con đang có ảnh → chặn", [
  T.pickDestProblem("D:/A/", ["D:\\A"]), T.pickDestProblem("D:/A/RAW", ["D:/A"], { fileCount: 5 }), T.pickDestProblem("D:/A/Moi", ["D:/A"], { fileCount: 0 }),
  T.pickDestProblem("D:/A/Chinh", ["D:/A"], { fileCount: 5, used: ["D:/A/Chinh"] }), T.pickDestProblem("D:/A/Khach Chon", ["D:/A"], { fileCount: 5 }), T.pickDestProblem("E:/X", ["D:/A"], { fileCount: 9 }),
], ["same", "has_files", null, null, null, null]);
const tjs = readFileSync(resolve(dir, "../ui/tools.js"), "utf8");
check("hỏi khi cắm thẻ: mặc định tắt, bản cũ tắt một lần", /ask: false, suggest/.test(tjs) && /if \(!cfg\.card\.askReset\) \{ cfg\.card\.ask = false; cfg\.card\.askReset = 1; \}/.test(tjs), true);
check("chép ảnh khách chọn mặc định cả JPG và RAW", /segButtons\(el\("kinds"\), "both"\)/.test(tjs), true);

/* ── Xuất JPG từ RAW ────────────────────────────────────────────────────── */
const rawDir = [
  { path: "R/A.NEF", rel: "A.NEF", name: "A.NEF", kind: "raw" },
  { path: "R/A.JPG", rel: "A.JPG", name: "A.JPG", kind: "photo" },
  { path: "R/B.NEF", rel: "B.NEF", name: "B.NEF", kind: "raw" },
  { path: "R/s/C.ARW", rel: "s/C.ARW", name: "C.ARW", kind: "raw" },
  { path: "R/s/D.CR3", rel: "s/D.CR3", name: "D.CR3", kind: "raw" },
];
check("đếm loại RAW", T.rawExtCounts(rawDir), { nef: 2, arw: 1, cr3: 1 });
const r1 = T.rawJobs(rawDir, { sep: "/", dest: "/out", exts: ["nef", "arw"], skipWithJpeg: true, keepTree: true });
check("bỏ RAW đã có JPG cùng tên, chỉ loại được chọn, giữ thư mục con",
  [r1.skipped, r1.jobs.map((j) => `${j.dst_dir}|${j.name}`)], [1, ["/out|B.jpg", "/out/s|C.jpg"]]);
const r2 = T.rawJobs(rawDir, { sep: "/", dest: "/hd/JPG Goc", exts: ["nef", "arw", "cr3"], skipWithJpeg: false, keepTree: false });
check("xuất vào JPG Goc hợp đồng: phẳng", r2.jobs.map((j) => j.dst_dir), ["/hd/JPG Goc", "/hd/JPG Goc", "/hd/JPG Goc", "/hd/JPG Goc"]);

/* ── Chốt an toàn ở Rust ────────────────────────────────────────────────── */
const rs = readFileSync(resolve(dir, "../src-tauri/src/main.rs"), "utf8");
const media = readFileSync(resolve(dir, "../src-tauri/src/media.rs"), "utf8");
check("công cụ chỉ chép file media (không .exe)", rs.includes("fn job_allowed") && rs.includes("media::is_media(&j.src)") && rs.includes("plain_media_name(&j.name)"), true);
check("tên đích không được chứa thư mục", /name\.contains\(\['\/', '\\\\', ':'\]\)/.test(rs), true);
check("không có đuôi chạy được trong danh sách media", ["exe", "bat", "cmd", "ps1", "dll", "lnk", "app", "sh"].some((e) => new RegExp(`"${e}"`).test(media.split("// ─── Đọc vùng byte")[0])), false);
check("gốc thư mục so theo từng cấp (không theo tiền tố chuỗi)", rs.includes("fn under_root") && rs.includes("under_root(&np, &norm_path(r))"), true);
check("chép không ghi đè (thêm _1, _2…)", media.includes("target = dst_dir.join(numbered(name, n));"), true);

console.log(fail === 0 ? "\nTất cả đạt." : `\n${fail} mục KHÔNG đạt.`);
process.exit(fail === 0 ? 0 : 1);
