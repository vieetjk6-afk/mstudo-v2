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
   * → { dirs: [rel cần tạo trên Drive, cha trước con], files: [{ rel, name, key, size, mtime }] }
   */
  function pairPlan(tree, man, now, settleMs) {
    const folders = (man && man.folders) || {};
    const uploaded = (man && man.uploaded) || {};
    const dirs = [], files = [];
    const sorted = [...(tree || [])].sort((a, b) => a.rel.split("/").length - b.rel.split("/").length);
    for (const d of sorted) {
      if (d.rel && !folders[d.rel]) dirs.push(d.rel);
      for (const e of d.entries || []) {
        if (e.is_dir || skipName(e.name)) continue;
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

  root.DriveCore = { MANIFEST, skipName, linkMap, pairPlan, subDirs, parentRel, baseRel, fmtSize, kindOf };
})(typeof globalThis !== "undefined" ? globalThis : window);
