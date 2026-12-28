/* MStudo Desktop — phần TÍNH TOÁN THUẦN của các công cụ ảnh (không DOM, không
 * gọi Rust) để kiểm thử được bằng Node: `npm run test:desktop-tools`.
 *
 * Nạp trong app bằng <script> thường: gắn vào window.ToolsCore. Trong Node:
 * `await import(".../tools-core.js")` rồi đọc globalThis.ToolsCore.
 */
(function (root) {
  "use strict";

  const pad = (n) => String(n).padStart(2, "0");

  /** Ghép đường dẫn theo dấu ngăn của máy (Windows "\\", macOS "/"). */
  function joinPath(sep, ...parts) {
    const s = parts.filter((p) => p !== undefined && p !== null && p !== "").join(sep);
    return s.replace(/[\\/]+/g, sep);
  }

  /** Thư mục cha / tên file của một đường dẫn (cả hai kiểu dấu ngăn). */
  function dirName(p) {
    const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
    if (i < 0) return "";
    return i === 0 ? p[0] : p.slice(0, i);
  }
  function baseName(p) {
    const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
    return i < 0 ? p : p.slice(i + 1);
  }
  /** Tên bỏ đuôi. */
  function stem(name) {
    const i = name.lastIndexOf(".");
    return i > 0 ? name.slice(0, i) : name;
  }
  function extOf(name) {
    const i = name.lastIndexOf(".");
    return i > 0 ? name.slice(i + 1).toLowerCase() : "";
  }

  /**
   * Ngày chụp của một file → "YYYY-MM-DD". Ưu tiên EXIF (giờ của máy ảnh, không
   * múi giờ — đúng ngày studio thấy trên máy ảnh), không có thì lấy ngày sửa file
   * theo GIỜ MÁY TÍNH (máy ảnh ghi giờ sửa file lúc chụp).
   */
  function shotDate(file) {
    if (file.taken && /^\d{4}-\d{2}-\d{2}/.test(file.taken)) return file.taken.slice(0, 10);
    const d = new Date(file.mtime_ms || 0);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** "YYYY-MM-DD" của hôm nay theo giờ máy. */
  function localToday(now = new Date()) {
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  /**
   * Thư mục theo ngày, KHÔNG DẤU (đã chốt): 2026/Thang 12/Ngay 06-12.
   * Trả về mảng đoạn để ghép theo dấu ngăn của máy.
   */
  function dateFolder(ymd) {
    const [y, m, d] = ymd.split("-");
    return [y, `Thang ${Number(m)}`, `Ngay ${d}-${m}`];
  }

  /** "2026-12-06" → "06/12/2026" để hiện cho người dùng. */
  function viDate(ymd) {
    const [y, m, d] = ymd.split("-");
    return `${d}/${m}/${y}`;
  }

  /**
   * Thư mục con theo loại file (đã chốt: tách RAW và JPG; JPG cho khách xem/chọn).
   * File .xmp đi theo RAW (Lightroom ghi .xmp cạnh RAW).
   */
  function kindFolder(kind) {
    if (kind === "video") return ["Video"];
    if (kind === "raw" || kind === "sidecar") return ["Photo", "RAW"];
    return ["Photo", "JPG"];
  }

  /**
   * Bỏ file phụ máy ảnh tự tạo trên thẻ: ảnh thu nhỏ của video Sony
   * (PRIVATE/M4ROOT/THMBNL), video proxy (SUB), thư mục quản lý của Canon…
   * — không phải ảnh studio chụp.
   */
  function cardFilter(files) {
    const junk = /(^|\/)(THMBNL|SUB|MISC|CANONMSC|\.thumbnails)(\/|$)/i;
    return files.filter((f) => f.kind && f.kind !== "other" && !junk.test(f.rel || ""));
  }

  /** Khoá nhận diện file trên thẻ đã chép (tên + cỡ + giờ sửa). */
  const importKey = (f) => `${f.name}|${f.size}|${f.mtime_ms}`;

  /**
   * Gom file trên thẻ theo ngày chụp. Bỏ file đã chép ở lần cắm trước
   * (`imported` là tập khoá). Trả danh sách ngày (mới trước) kèm số ảnh / video.
   */
  function groupCard(files, imported) {
    const byDate = new Map();
    let skipped = 0;
    for (const f of files) {
      if (imported && imported.has(importKey(f))) { skipped++; continue; }
      const date = shotDate(f);
      if (!byDate.has(date)) byDate.set(date, { date, files: [], photos: 0, raws: 0, videos: 0, bytes: 0 });
      const g = byDate.get(date);
      g.files.push(f);
      g.bytes += f.size || 0;
      if (f.kind === "video") g.videos++;
      else if (f.kind === "raw") g.raws++;
      else if (f.kind === "photo") g.photos++;
    }
    const groups = [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    return { groups, skipped };
  }

  /**
   * Việc chép cho một đợt: mỗi file → {src, dst_dir, name}.
   *  - mode "default": {gốc}/{năm}/Thang M/Ngay DD-MM/{Photo/JPG|Photo/RAW|Video}
   *  - mode "custom":  {thư mục chọn}/[Ngay DD-MM nếu nhiều ngày]/{Photo/JPG|…}
   */
  function cardJobs(groups, { sep, root, mode = "default" }) {
    const jobs = [];
    const multi = groups.length > 1;
    for (const g of groups) {
      const dateParts = mode === "default" ? dateFolder(g.date) : multi ? [dateFolder(g.date)[2]] : [];
      for (const f of g.files) {
        jobs.push({ src: f.path, dst_dir: joinPath(sep, root, ...dateParts, ...kindFolder(f.kind)), name: f.name, kind: f.kind, date: g.date });
      }
    }
    return jobs;
  }

  /** Đổi thư mục gốc của các việc (bản sao lưu: cùng cấu trúc, khác ổ). */
  function rebaseJobs(jobs, fromRoot, toRoot, sep) {
    const norm = (p) => p.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
    const from = norm(fromRoot);
    return jobs.map((j) => {
      const d = j.dst_dir.replace(/[\\/]+/g, "/");
      const rest = norm(d).startsWith(from) ? d.slice(from.length) : "";
      return { ...j, dst_dir: joinPath(sep, toRoot, rest) };
    });
  }

  /** Hợp đồng chụp đúng những ngày vừa chép (gợi ý chép vào thư mục hợp đồng). */
  function contractsOnDates(contracts, dates) {
    const want = new Set(dates);
    return (contracts || []).filter((c) => c && c.event_date && want.has(String(c.event_date).slice(0, 10)) && c.status !== "cancelled");
  }

  /**
   * Thư mục đích trong cây hợp đồng cho từng loại file, từ sơ đồ cây máy chủ trả
   * ({path, role, excluded}): JPG → thư mục album chọn (JPG Goc); RAW → thư mục
   * tên có chữ "raw"; video → thư mục video bị loại khỏi Drive (Video Goc), không
   * có thì thư mục video đầu tiên.
   */
  function contractTargets(tree) {
    const nodes = tree || [];
    const photo = nodes.filter((n) => /^photo\//i.test(n.path));
    const video = nodes.filter((n) => /^video\//i.test(n.path));
    const jpg = photo.find((n) => n.role === "selection") || null;
    const raw = photo.find((n) => /raw/i.test(n.path)) || null;
    const vid = video.find((n) => n.excluded) || video[0] || null;
    return { photo: jpg && jpg.path, raw: raw && raw.path, video: vid && vid.path };
  }

  // ─── Lọc ảnh theo tên ──────────────────────────────────────────────────────

  /** Khoá ghép tên — CÙNG luật với web (src/lib/face-people.ts → matchKey). */
  function matchKey(name) {
    return String(name).replace(/\.[^./\\]+$/, "").trim().toLowerCase();
  }

  /** Tách danh sách tên dán vào (xuống dòng, phẩy, chấm phẩy, tab). */
  function parseNames(text) {
    return String(text || "").split(/[\n,;\t]+/).map((s) => s.trim()).filter(Boolean);
  }

  /**
   * Ghép danh sách tên với file trong thư mục.
   *  opts.kinds: loại được chép ({photo, raw, video} = true/false)
   *  opts.xmp:   kèm file .xmp cùng tên (studio có thể bỏ)
   * Trả về file cần chép, tên KHÔNG tìm thấy file nào, và số tên khớp.
   */
  function matchNames(files, names, opts = {}) {
    const kinds = opts.kinds || { photo: true, raw: true, video: true };
    const xmp = opts.xmp !== false;
    const want = new Map();
    for (const n of names) {
      const k = matchKey(n);
      if (k && !want.has(k)) want.set(k, n);
    }
    const found = new Set();
    const picked = [];
    for (const f of files) {
      const k = matchKey(f.name);
      if (!want.has(k)) continue;
      const ok = f.kind === "sidecar" ? xmp : !!kinds[f.kind];
      if (f.kind !== "sidecar") found.add(k);
      if (ok) picked.push(f);
    }
    const missing = [...want.entries()].filter(([k]) => !found.has(k)).map(([, n]) => n);
    return { picked, missing, matched: found.size, wanted: want.size };
  }

  // ─── Xuất JPG từ RAW ───────────────────────────────────────────────────────

  /**
   * Việc xuất cho danh sách file trong thư mục RAW.
   *  - chỉ đuôi RAW được chọn (`exts`);
   *  - `skipWithJpeg`: bỏ RAW đã có JPG/JPEG cùng tên cùng thư mục;
   *  - đích "custom": giữ cấu trúc thư mục con; đích hợp đồng: phẳng (JPG Goc).
   */
  function rawJobs(files, { sep, dest, exts, skipWithJpeg = true, keepTree = true }) {
    const extSet = new Set((exts || []).map((e) => e.toLowerCase()));
    const jpgs = new Set();
    for (const f of files) {
      if (f.kind === "photo" && /^(jpe?g)$/i.test(extOf(f.name))) jpgs.add(`${dirName(f.rel || "")}|${matchKey(f.name)}`);
    }
    const jobs = [];
    let skipped = 0;
    for (const f of files) {
      if (f.kind !== "raw" || !extSet.has(extOf(f.name))) continue;
      const relDir = dirName(f.rel || "");
      if (skipWithJpeg && jpgs.has(`${relDir}|${matchKey(f.name)}`)) { skipped++; continue; }
      jobs.push({ src: f.path, dst_dir: keepTree && relDir ? joinPath(sep, dest, relDir) : dest, name: stem(f.name) + ".jpg" });
    }
    return { jobs, skipped };
  }

  /** Đếm đuôi RAW có trong thư mục (để hiện ô chọn loại RAW). */
  function rawExtCounts(files) {
    const m = {};
    for (const f of files) if (f.kind === "raw") { const e = extOf(f.name); m[e] = (m[e] || 0) + 1; }
    return m;
  }

  // ─── Khách chọn xong → gom ảnh cho thợ chỉnh ───────────────────────────────
  const PICK_DIR = "Khach Chon";
  const normPath = (x) => String(x || "").replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
  /** Bỏ trùng + bỏ thư mục nằm trong thư mục khác đã có (quét đệ quy thì thừa). */
  function outerRoots(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    return list.filter((p, i) => !list.some((q, j) => j !== i && (normPath(p) === normPath(q) ? j < i : normPath(p).startsWith(normPath(q) + "/"))));
  }
  /** File nằm trong một thư mục “Khach Chon” (bản đã gom) — không gom lại lần nữa. */
  const inPickDir = (path) => normPath(path).split("/").includes(PICK_DIR.toLowerCase());
  /**
   * File là BẢN CHÉP ảnh khách chọn chứ không phải ảnh gốc: nằm trong thư mục
   * “Khach Chon”, hoặc trong thư mục studio đã chọn để chép (`dests`) — chỉ tính
   * phần BÊN DƯỚI thư mục đang quét. Chọn chính thư mục đó làm album thì vẫn lấy.
   */
  function isPickCopy(path, scanRoot, dests) {
    const p = normPath(path), r = normPath(scanRoot);
    const rel = p.startsWith(r + "/") ? p.slice(r.length + 1) : p;
    if (rel.split("/").slice(0, -1).includes(PICK_DIR.toLowerCase())) return true;
    return (dests || []).some((d) => {
      const n = normPath(d);
      return n && n.startsWith(r + "/") && p.startsWith(n + "/");
    });
  }

  /**
   * Chỗ chép ảnh khách chọn có dùng được không: null = được; "same" = trùng thư
   * mục ảnh gốc; "has_files" = thư mục con đang có ảnh sẵn (rất có thể là ảnh gốc
   * — chép vào thì lẫn, và ảnh ở đó sẽ bị coi là bản chép, biến khỏi album).
   */
  function pickDestProblem(dest, srcs, { used = [], fileCount = 0 } = {}) {
    const d = normPath(dest);
    if ((srcs || []).some((s) => normPath(s) === d)) return "same";
    const inside = (srcs || []).some((s) => d.startsWith(normPath(s) + "/"));
    const known = d.split("/").pop() === PICK_DIR.toLowerCase() || used.some((u) => normPath(u) === d);
    return inside && !known && fileCount > 0 ? "has_files" : null;
  }

  /**
   * File cần chép cho danh sách ảnh khách chọn. kinds: "both" | "jpg" | "raw"
   * (.xmp đi theo RAW). missing = không thấy file nào của ảnh; lacking = có ảnh
   * nhưng không có loại file studio cần (vd chỉ chép RAW mà ảnh chỉ có JPG).
   */
  function pickPlan(files, names, kinds) {
    const raw = kinds !== "jpg", photo = kinds !== "raw";
    const m = matchNames(files, names, { kinds: { photo, raw, video: false }, xmp: raw });
    const main = m.picked.filter((f) => f.kind !== "sidecar");
    const have = new Set(main.map((f) => matchKey(f.name)));
    const gone = new Set(m.missing.map(matchKey));
    const lacking = [];
    const seen = new Set();
    for (const n of names) {
      const k = matchKey(n);
      if (!k || seen.has(k) || have.has(k) || gone.has(k)) continue;
      seen.add(k); lacking.push(n);
    }
    return {
      picked: main.length ? m.picked : [], missing: m.missing, lacking, matched: have.size, wanted: m.wanted,
      photos: main.filter((f) => f.kind === "photo").length, raws: main.filter((f) => f.kind === "raw").length,
    };
  }

  /**
   * Album khách bấm “Chọn xong”: album nào mới báo (chưa thấy, hoặc khách chọn
   * lại sau lần báo trước). Lần chạy đầu (first) không báo — chỉ ghi nhận.
   * seen: albumId → doneAt đã báo.
   */
  function picksFresh(albums, seen, first) {
    if (first) return [];
    return albums.filter((a) => a && a.doneAt && seen[a.id] !== a.doneAt);
  }

  const api = {
    joinPath, dirName, baseName, stem, extOf, shotDate, localToday, dateFolder, viDate, kindFolder,
    importKey, cardFilter, groupCard, cardJobs, rebaseJobs, contractsOnDates, contractTargets,
    matchKey, parseNames, matchNames, rawJobs, rawExtCounts, PICK_DIR, outerRoots, inPickDir, isPickCopy, pickDestProblem, pickPlan, picksFresh,
  };
  root.ToolsCore = api;
})(typeof window !== "undefined" ? window : globalThis);
