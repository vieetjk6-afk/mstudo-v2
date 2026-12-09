/* MStudo Desktop — phần TÍNH TOÁN của trang Google Drive (không gọi Tauri/DOM,
 * kiểm thử được bằng Node: desktop/test/desktop-drive.mjs).
 *   - linkMap: thư mục Drive nào đang liên kết với thư mục nào trên máy (cây hợp
 *     đồng đồng bộ + thư mục studio tự liên kết).
 *   - pairPlan: duyệt cây thư mục trên máy → thư mục con cần tạo trên Drive + file
 *     cần tải lên (mới / đã sửa), bỏ file hệ thống, file đang chép dở.
 */
(function (root) {
  // Manifest liên kết nằm ngay trong thư mục trên máy (giống cây hợp đồng).
  const MANIFEST = "mstudo-drive.json";
  const SKIP = new Set([MANIFEST, "desktop.ini", "thumbs.db", ".ds_store"]);
  const skipName = (n) => !n || n.startsWith(".") || n.startsWith("~") || SKIP.has(n.toLowerCase()) || /\.mstudo-part$/i.test(n);

  /**
   * driveId → đường dẫn trên máy.
   * plans: [{ folderId, pathSegments, tree: [{ path, id }] }] (cache cây hợp đồng)
   * pairs: { id: { local, driveId, folders?: { rel: driveId } } }
   */
  function linkMap(plans, mediaDir, pairs, join) {
    const m = new Map();
    if (mediaDir) {
      for (const p of plans || []) {
        if (!p || !Array.isArray(p.pathSegments) || !p.pathSegments.length) continue;
        const base = join(mediaDir, ...p.pathSegments);
        if (p.folderId) m.set(p.folderId, base);
        for (const n of p.tree || []) if (n && n.id) m.set(n.id, join(base, n.path));
      }
    }
    for (const pr of Object.values(pairs || {})) {
      if (!pr || !pr.driveId || !pr.local) continue;
      m.set(pr.driveId, pr.local);
      for (const [rel, id] of Object.entries(pr.folders || {})) if (id) m.set(id, join(pr.local, rel));
    }
    return m;
  }

  /**
   * Kế hoạch đồng bộ một thư mục liên kết.
   * tree: [{ rel: "" | "Ngay 1" | "Ngay 1/Sang", entries: [{ name, is_dir, size, mtime_ms }] }]
   * man: { folders: { rel: id }, uploaded: { "rel/name": { size, mtime, id } } }
   * kinds: "jpg" | "raw" | "both" (tuỳ chọn loại file tải lên; bỏ trống = mọi file)
   * → { dirs: [rel cần tạo trên Drive, cha trước con], files: [{ rel, name, key, size, mtime }] }
   */
  function pairPlan(tree, man, now, settleMs, kinds) {
    const folders = (man && man.folders) || {};
    const uploaded = (man && man.uploaded) || {};
    const dirs = [], files = [];
    const sorted = [...(tree || [])].sort((a, b) => a.rel.split("/").length - b.rel.split("/").length);
    for (const d of sorted) {
      if (d.rel && !folders[d.rel]) dirs.push(d.rel);
      for (const e of d.entries || []) {
        if (e.is_dir || skipName(e.name)) continue;
        if (kinds && !syncKindOk(e.name, kinds)) continue; // Chỉ JPG / Chỉ RAW / cả hai
        const key = (d.rel ? d.rel + "/" : "") + e.name;
        const prev = uploaded[key];
        if (prev && prev.size === e.size && prev.mtime === e.mtime_ms) continue;
        if (now - (e.mtime_ms || 0) < settleMs) continue; // có thể đang chép dở
        files.push({ rel: d.rel, name: e.name, key, size: e.size || 0, mtime: e.mtime_ms || 0 });
      }
    }
    return { dirs, files };
  }

  /** Thư mục con cần duyệt tiếp (bỏ thư mục ẩn / hệ thống). */
  const subDirs = (entries) => (entries || []).filter((e) => e.is_dir && !skipName(e.name)).map((e) => e.name);

  const parentRel = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
  const baseRel = (rel) => rel.slice(rel.lastIndexOf("/") + 1);

  function fmtSize(b) {
    if (!b) return "";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0, v = b;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i ? v.toFixed(v < 10 ? 1 : 0) : v) + " " + u[i];
  }

  /** Loại file để chọn biểu tượng. */
  function kindOf(item) {
    if (item.folder) return "folder";
    const m = item.mime || "";
    if (m.startsWith("image/")) return "image";
    if (m.startsWith("video/")) return "video";
    if (m === "application/pdf") return "pdf";
    if (m.includes("spreadsheet") || m.includes("excel")) return "sheet";
    if (m.includes("word") || m.includes("document")) return "doc";
    return "file";
  }

  /** "HH:MM" → phút trong ngày (sai định dạng → null). */
  function minutesOf(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return +m[1] * 60 + +m[2];
  }
  /** Giờ `d` có nằm trong khung [from, to) không — khung qua đêm (22:00 → 06:00) cũng được. */
  function inWindow(d, from, to) {
    const a = minutesOf(from), b = minutesOf(to);
    if (a == null || b == null || a === b) return true; // khung lỗi / trùng giờ = cả ngày
    const t = d.getHours() * 60 + d.getMinutes();
    return a < b ? t >= a && t < b : t >= a || t < b;
  }
  /**
   * Cài đặt mạng đang áp dụng lúc `d`:
   *   limitBps — giới hạn tải lên (byte/giây, 0 = không), theo khung giờ (hoặc cả ngày)
   *   deferAbove — file lớn hơn (byte) thì hoãn tới khung giờ đêm (0 = không hoãn)
   */
  function netPolicy(net, d) {
    const n = net || {};
    const mbps = Math.max(0, Number(n.limitMbps) || 0);
    const limiting = !!n.limitOn && mbps > 0 && (n.limitAllDay || inWindow(d, n.limitFrom, n.limitTo));
    const bigMb = Math.max(0, Number(n.bigMb) || 0);
    const deferring = !!n.nightOn && bigMb > 0 && !inWindow(d, n.nightFrom, n.nightTo);
    return { limitBps: limiting ? Math.round((mbps * 1e6) / 8) : 0, deferAbove: deferring ? bigMb * 1024 * 1024 : 0 };
  }

  // ─── Loại file tải lên Drive: JPG / RAW / cả hai ─────────────────────────────
  // Cùng danh sách đuôi với src-tauri/src/media.rs. Tự phân loại theo đuôi file —
  // studio bỏ chung JPG + RAW một thư mục cũng được, khỏi tách riêng.
  const RAW_EXTS = new Set(["3fr", "arw", "cr2", "cr3", "crw", "dcr", "dng", "erf", "fff", "gpr", "iiq", "kdc", "mef", "mos", "mrw", "nef", "nrw", "orf", "pef", "raf", "raw", "rw2", "rwl", "sr2", "srf", "srw", "x3f"]);
  const JPG_EXTS = new Set(["jpg", "jpeg", "heic", "heif", "hif", "png", "tif", "tiff", "webp"]);
  const extOf = (n) => { const s = String(n || ""); const i = s.lastIndexOf("."); return i > 0 ? s.slice(i + 1).toLowerCase() : ""; };
  /** "raw" (kèm .xmp đi theo RAW) | "jpg" (ảnh thường) | "other" (video, tài liệu…) */
  function fileClass(name) {
    const e = extOf(name);
    if (RAW_EXTS.has(e) || e === "xmp") return "raw";
    if (JPG_EXTS.has(e)) return "jpg";
    return "other";
  }
  /** mode: "jpg" | "raw" | "both" — file này có được tải lên Drive không. Video / file khác luôn tải. */
  function syncKindOk(name, mode) {
    const c = fileClass(name);
    if (c === "other" || mode === "both") return true;
    return mode === "raw" ? c === "raw" : c === "jpg";
  }

  // ─── Thư mục liên kết: kéo file mới từ Drive về máy ─────────────────────────
  /**
   * So cây Drive (driveTree: [{ rel, items }]) với cây trên máy (localTree:
   * [{ rel, entries }]) + manifest → việc kéo về.
   *  - map:   thư mục Drive chưa có trong manifest (để tải lên dùng lại, khỏi tạo trùng)
   *  - adopt: file Drive đã có sẵn trên máy (cùng tên, cùng cỡ) → ghi manifest, không tải lại
   *  - get:   file Drive chưa có trên máy → tải về. File đã từng tải lên / tải về
   *           (id trong manifest) thì bỏ qua — xoá trên máy là thôi, không kéo lại.
   *           Trùng tên mà khác cỡ → giữ bản trên máy (bản trên máy sẽ được tải lên).
   *  - mkdirs: thư mục trên máy cần tạo cho file tải về (cha trước con)
   */
  function pullPlan(driveTree, localTree, man, extraKnown) {
    const uploaded = (man && man.uploaded) || {};
    const folders = (man && man.folders) || {};
    const known = new Set([...Object.values(uploaded).map((u) => u && u.id).filter(Boolean), ...Object.keys((man && man.pulled) || {}), ...(extraKnown || [])]);
    const local = new Map(), localDirs = new Set([""]);
    for (const d of localTree || []) {
      localDirs.add(d.rel);
      for (const e of d.entries || []) if (!e.is_dir) local.set((d.rel ? d.rel + "/" : "") + e.name, e);
    }
    const map = {}, adopt = [], get = [];
    for (const d of driveTree || []) {
      for (const it of d.items || []) {
        // Tên Drive có ký tự Windows không cho đặt (/ \\ : * ? " < > |) → bỏ qua.
        if (!it.name || /[\\/:*?"<>|\u0000-\u001f]/.test(it.name) || /[. ]$/.test(it.name)) continue;
        const key = (d.rel ? d.rel + "/" : "") + it.name;
        if (it.folder) { if (!folders[key]) map[key] = it.id; continue; }
        if (skipName(it.name) || /^application\/vnd\.google-apps\./.test(it.mime || "") || known.has(it.id)) continue;
        const e = local.get(key);
        if (e) { if (e.size === it.size) adopt.push({ key, id: it.id, size: e.size, mtime: e.mtime_ms || 0 }); continue; }
        get.push({ rel: d.rel, key, id: it.id, name: it.name, size: it.size || 0 });
      }
    }
    const need = new Set();
    for (const g of get) for (let r = g.rel; r && !localDirs.has(r); r = parentRel(r)) need.add(r);
    const mkdirs = [...need].sort((a, b) => a.split("/").length - b.split("/").length);
    return { map, adopt, get, mkdirs };
  }

  // ─── Dọn ổ cứng an toàn ──────────────────────────────────────────────────────
  /**
   * Hợp đồng có thể dọn ảnh trên máy: đã HOÀN THÀNH và ngày chụp (không có thì
   * ngày cập nhật) cũ hơn `months` tháng. Ngày hỏng → không dọn.
   */
  function cleanCandidates(contracts, now, months) {
    const cut = now - Math.max(1, Number(months) || 0) * 30.44 * 86_400_000;
    return (contracts || []).filter((c) => {
      if (!c || c.status !== "completed") return false;
      const t = Date.parse(String(c.event_date || c.updated_at || "").slice(0, 10));
      return Number.isFinite(t) && t < cut;
    });
  }
  /**
   * File nào trong một thư mục trên máy ĐÃ CÓ THẬT trên Drive (để xoá bản trên máy).
   * Chỉ tính là có khi: manifest ghi đã tải với đúng cỡ + mtime và file Drive cùng
   * id còn đó, cùng cỡ — hoặc Drive có file cùng tên, cùng cỡ. Còn lại giữ.
   * entries: list_dir · driveItems: drive_list (đủ trang) · uploaded: manifest.
   * → { ok: [{ name, size }], keep: [{ name, size }] }
   */
  function verifyOnDrive(entries, driveItems, uploaded, nodePath) {
    const files = (driveItems || []).filter((i) => i && !i.folder);
    const byId = new Map(files.map((i) => [i.id, i]));
    const byName = new Set(files.map((i) => i.name + "|" + i.size));
    const ok = [], keep = [];
    for (const e of entries || []) {
      if (!e || e.is_dir || skipName(e.name) || !(e.size > 0)) continue;
      const m = (uploaded || {})[(nodePath ? nodePath + "/" : "") + e.name];
      const viaMan = m && m.id && m.size === e.size && m.mtime === e.mtime_ms && byId.has(m.id) && byId.get(m.id).size === e.size;
      (viaMan || byName.has(e.name + "|" + e.size) ? ok : keep).push({ name: e.name, size: e.size });
    }
    return { ok, keep };
  }
  /** Ổ sắp đầy: còn dưới `minGb` GB (studio tự đặt). */
  function lowDisk(space, minGb) {
    if (!space || !(space.total > 0)) return false;
    return space.free < Math.max(1, Number(minGb) || 0) * 1024 ** 3;
  }

  root.DriveCore = { MANIFEST, skipName, linkMap, pairPlan, subDirs, parentRel, baseRel, fmtSize, kindOf, minutesOf, inWindow, netPolicy, fileClass, syncKindOk, pullPlan, cleanCandidates, verifyOnDrive, lowDisk };
})(typeof globalThis !== "undefined" ? globalThis : window);
