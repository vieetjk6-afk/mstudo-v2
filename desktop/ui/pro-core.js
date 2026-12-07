/* MStudo Desktop — phần TÍNH TOÁN (thuần, có test: desktop/test/desktop-pro.mjs) của
 *   - Tối ưu Adobe: đọc thông tin máy → danh sách gợi ý cho Lightroom Classic,
 *     Photoshop, Camera Raw (ổ SSD/HDD, RAM, card đồ hoạ, màn hình, cache…).
 *   - Album từ máy studio: chọn thư mục / ảnh để đăng album, chữ ký thay đổi,
 *     danh sách thư mục cho máy chủ ảnh.
 * Không gọi Tauri, không đụng DOM.
 */
(function (root) {
  // ─── Tối ưu Adobe ──────────────────────────────────────────────────────────
  const DEDICATED = /nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|radeon \d|arc a\d|intel arc/i;

  /** Ổ chứa một đường dẫn (Windows "D:", macOS điểm gắn dài nhất). */
  function diskOf(path, disks) {
    if (!path || !Array.isArray(disks)) return null;
    const p = String(path);
    const win = /^([a-zA-Z]):/.exec(p);
    if (win) return disks.find((d) => String(d.mount || "").toUpperCase() === win[1].toUpperCase() + ":") || null;
    let best = null;
    for (const d of disks) {
      const m = String(d.mount || "");
      if (m && (p === m || p.startsWith(m.endsWith("/") ? m : m + "/") || m === "/") && (!best || m.length > best.mount.length)) best = d;
    }
    return best;
  }

  function isSsd(d) {
    if (!d) return null;
    const media = String(d.media || "").toUpperCase();
    const bus = String(d.bus || "").toUpperCase();
    if (media === "SSD" || media.includes("SOLID") || bus === "NVME" || bus.includes("PCI") || bus.includes("APPLE FABRIC")) return true;
    if (media === "HDD" || media.includes("ROTATIONAL")) return false;
    return null; // không rõ
  }

  /** Kích thước preview chuẩn của Lightroom theo màn lớn nhất. */
  function previewSize(screens) {
    const edge = Math.max(0, ...(screens || []).map((s) => Math.max(+s.w || 0, +s.h || 0)));
    if (!edge) return null;
    for (const v of [2880, 2560, 2048, 1680, 1440]) if (edge >= v) return v;
    return 1024;
  }

  /** Dung lượng cache Camera Raw nên đặt (GB) theo chỗ trống ổ SSD. */
  function acrCacheGb(freeGb) {
    if (freeGb >= 300) return 50;
    if (freeGb >= 120) return 30;
    if (freeGb >= 60) return 20;
    return 10;
  }

  const gb = (mb) => Math.round((mb / 1024) * 10) / 10;

  /**
   * Gợi ý từ thông tin máy (adobe_info). Mỗi mục: { id, level: "ok"|"warn"|"tip",
   * area, title, detail, action? } — action là thao tác app tự làm được.
   */
  function recommend(info, state = {}) {
    const out = [];
    const add = (id, level, area, title, detail, action) => out.push({ id, level, area, title, detail, action: action || null });
    if (!info) return out;
    const win = info.platform === "windows";
    const ram = +info.ram_gb || 0;
    const gpus = info.gpus || [];
    const dedicated = gpus.filter((g) => DEDICATED.test(g.name || ""));
    const bestVram = Math.max(0, ...gpus.map((g) => +g.vram_mb || 0));
    const sysDisk = diskOf(win ? "C:" : "/", info.disks);

    // RAM
    if (ram && ram < 8) add("ram", "warn", "Máy", `RAM ${ram} GB — quá ít cho Lightroom`, "Lightroom Classic cần tối thiểu 8 GB, nên 16 GB trở lên. Bật Smart Preview khi chỉnh sửa để đỡ nặng.");
    else if (ram && ram < 16) add("ram", "warn", "Máy", `RAM ${ram} GB — nên dùng Smart Preview`, "Lightroom › Preferences › Performance: bật “Use Smart Previews instead of Originals for image editing”. Nâng lên 16–32 GB sẽ mượt hơn rõ.");
    else if (ram) add("ram", "ok", "Máy", `RAM ${ram} GB`, ram >= 32 ? "Đủ cho Lightroom + Photoshop mở cùng lúc." : "Đủ dùng. Nếu hay mở cùng Photoshop, 32 GB sẽ thoải mái hơn.");

    // Card đồ hoạ
    if (dedicated.length) {
      add("gpu", "ok", "Lightroom", `Card đồ hoạ rời: ${dedicated[0].name}${dedicated[0].vram_mb ? ` (${gb(dedicated[0].vram_mb)} GB)` : ""}`,
        "Lightroom › Preferences › Performance › Use Graphics Processor: Auto (hoặc Custom bật cả 3 ô). Cập nhật driver card đồ hoạ bản mới (Studio Driver với NVIDIA).");
      if (win && gpus.length > 1) {
        const prefs = Object.values(info.gpu_pref || {});
        const set = prefs.length && prefs.every((v) => String(v || "").includes("GpuPreference=2"));
        add("gpu_pref", set ? "ok" : "warn", "Máy", set ? "Lightroom/Photoshop dùng card rời" : "Lightroom/Photoshop có thể đang chạy bằng card tích hợp",
          set ? "Đã đặt Windows › Graphics settings › High performance." : "Máy có 2 card: đặt Lightroom và Photoshop luôn chạy bằng card rời (Hiệu suất cao).",
          set ? null : "gpu_pref_set");
      }
    } else if (gpus.length) {
      const apple = gpus.some((g) => /apple/i.test(g.name || ""));
      add("gpu", apple ? "ok" : "tip", "Lightroom", apple ? `Chip đồ hoạ Apple (${gpus[0].name})` : `Chỉ có card tích hợp: ${gpus[0].name || "?"}`,
        apple ? "Use Graphics Processor: Auto." : `Lightroom › Preferences › Performance › Use Graphics Processor: Custom — chỉ bật “Use GPU for display”${bestVram && bestVram < 2048 ? " (card ít bộ nhớ, bật thêm dễ chậm hơn)" : ""}.`);
    }

    // Chế độ điện (Windows)
    if (win && info.power) {
      add("power", info.power.high ? "ok" : "warn", "Máy", info.power.high ? `Chế độ điện: ${info.power.name}` : `Chế độ điện đang là “${info.power.name || "?"}”`,
        info.power.high ? "CPU chạy hết tốc độ khi xuất ảnh." : "Chuyển sang Hiệu suất cao để CPU không tự hạ xung khi xuất ảnh / dựng preview.", info.power.high ? null : "power_high");
    }

    // Catalog
    const cat = info.catalog;
    if (cat && cat.path) {
      const d = diskOf(cat.path, info.disks);
      const ssd = isSsd(d);
      if (ssd === false) add("catalog_disk", "warn", "Lightroom", "Catalog đang nằm trên ổ HDD", `Chuyển thư mục catalog (${cat.path}) sang ổ SSD — Lightroom đọc catalog + preview liên tục, ổ HDD là nguyên nhân giật lag hay gặp nhất. Ảnh gốc để HDD vẫn được.`);
      else if (ssd) add("catalog_disk", "ok", "Lightroom", "Catalog nằm trên ổ SSD", cat.path);
      if (cat.size_mb && cat.size_mb > 2048) add("catalog_size", "tip", "Lightroom", `Catalog nặng ${gb(cat.size_mb)} GB`, "File › Optimize Catalog mỗi tháng; tách catalog theo năm nếu quá lớn. Edit › Catalog Settings: đặt Back up catalog “Once a week, when exiting”.");
      if (cat.previews_mb && cat.previews_mb > 50 * 1024) add("previews", "tip", "Lightroom", `Bộ preview ${gb(cat.previews_mb)} GB`, "Library › Previews › Discard 1:1 Previews cho các show đã giao khách. Catalog Settings › Automatically Discard 1:1 Previews: After 30 Days.");
    } else if (info.apps?.some((a) => a.app === "lightroom")) {
      add("catalog_disk", "tip", "Lightroom", "Chưa đọc được vị trí catalog", "Mở Lightroom một lần rồi kiểm tra lại. Catalog nên đặt trên ổ SSD.");
    }

    // Preview chuẩn
    const ps = previewSize(info.screens);
    if (ps) add("preview", "tip", "Lightroom", `Standard Preview Size: ${ps} px (hoặc Auto)`, `Edit › Catalog Settings › File Handling: Standard Preview Size ${ps} px, Preview Quality Medium. Lúc nhập ảnh chọn Build Previews: Standard; chỉ dựng 1:1 khi cần soi nét.`);

    // Cache Camera Raw
    const ssdDisks = (info.disks || []).filter((d) => isSsd(d));
    const bestSsd = ssdDisks.sort((a, b) => (b.free_gb || 0) - (a.free_gb || 0))[0];
    const want = acrCacheGb(bestSsd ? bestSsd.free_gb || 0 : sysDisk ? sysDisk.free_gb || 0 : 0);
    const now = info.acr_cache?.size_mb ? ` Hiện dùng ${gb(info.acr_cache.size_mb)} GB.` : "";
    add("acr_cache", "tip", "Camera Raw", `Cache Camera Raw: ${want} GB${bestSsd ? ` trên ổ ${bestSsd.mount}` : ""}`,
      `Lightroom › Preferences › Performance › Camera Raw Cache Settings (Photoshop: Preferences › Camera Raw › Performance): Maximum Size ${want} GB, đặt trên ổ SSD.${now}`);

    // Photoshop
    if (info.apps?.some((a) => a.app === "photoshop")) {
      const scratch = ssdDisks.find((d) => !/^c:?$/i.test(String(d.mount || "")) && d.mount !== "/") || bestSsd;
      add("ps_memory", "tip", "Photoshop", "Photoshop: RAM 70–80%, scratch disk SSD",
        `Preferences › Performance: Memory Usage 70–80%, History States 20–30, Cache Levels 4–6. Scratch Disks: chọn ${scratch ? `ổ ${scratch.mount}` : "ổ SSD"} (ưu tiên ổ SSD không phải ổ hệ điều hành).`);
    }

    // Dịch vụ Adobe (Windows)
    const auto = (info.services || []).filter((s) => s.start === "Automatic");
    if (win && auto.length) add("services", "tip", "Máy", `${auto.length} dịch vụ Adobe tự chạy cùng Windows`, `${auto.map((s) => s.name).join(", ")} — chuyển sang “chạy khi cần” cho máy khởi động nhẹ hơn. Cần quyền quản trị (Windows sẽ hỏi).`, "services_manual");

    // App nền đang chạy
    const bg = (info.running || []).filter((n) => !/lightroom/i.test(n));
    if (bg.length) add("bg", "tip", "Máy", `${bg.length} app nền Adobe đang chạy`, `${bg.join(", ")} — có thể tắt khi đang chỉnh ảnh (bật tự động ở mục “Khi mở Lightroom”).`, "kill_bg");

    if (state.watch === false && info.apps?.some((a) => a.app === "lightroom")) {
      add("watch", "tip", "Lightroom", "Tự tắt app nền khi mở Lightroom", "Bật ở mục “Khi mở Lightroom” bên dưới: chờ Lightroom nhận bản quyền xong rồi mới tắt.");
    }
    const order = { warn: 0, tip: 1, ok: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  // ─── Album từ máy studio ───────────────────────────────────────────────────
  const THUMB_EXTS = ["jpg", "jpeg", "png"];
  const ext = (n) => (/\.([^.]+)$/.exec(n || "") || [])[1]?.toLowerCase() || "";

  /**
   * Thư mục được đăng album theo vai trò (từ cây thư mục hợp đồng). Studio TẮT
   * đồng bộ Drive (thumb) thì chỉ thư mục ảnh — video cần Drive.
   */
  function albumDirs(tree, thumbMode) {
    const out = { selection: [], delivery: [] };
    for (const n of tree || []) {
      if (n.excluded || (n.role !== "selection" && n.role !== "delivery")) continue;
      if (thumbMode && !/^Photo\//i.test(n.path)) continue;
      out[n.role].push(n.path);
    }
    return out;
  }

  /**
   * Ảnh để đăng: scans = [{ dir: "Photo/JPG Goc", role, files: [{ name, kind, size, mtime_ms, path }] }].
   * Bỏ file đang chép dở (sửa < settleMs), bỏ file ẩn; thumbMode chỉ lấy JPG/PNG.
   */
  function publishFiles(scans, { thumbMode = false, now = Date.now(), settleMs = 60_000 } = {}) {
    const out = [];
    const seen = new Set();
    for (const s of scans || []) {
      const files = (s.files || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name), "en", { numeric: true }));
      for (const f of files) {
        if (!f.name || f.name.startsWith(".") || f.name.startsWith("~")) continue;
        if (now - (+f.mtime_ms || 0) < settleMs) continue;
        const okKind = thumbMode ? f.kind === "photo" && THUMB_EXTS.includes(ext(f.name)) : f.kind === "photo" || f.kind === "video";
        if (!okKind) continue;
        const local_id = `${s.dir}/${f.name}`;
        if (seen.has(local_id.toLowerCase())) continue;
        seen.add(local_id.toLowerCase());
        out.push({ local_id, role: s.role, name: f.name, path: f.path, size: +f.size || 0, mtime: +f.mtime_ms || 0 });
      }
    }
    return out;
  }

  /** Chữ ký danh sách ảnh — đổi là phải đăng lại. */
  function signature(files) {
    let h = 0;
    const s = (files || []).map((f) => `${f.local_id}|${f.size}|${f.mtime}`).join("\n");
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    return `${(files || []).length}:${(h >>> 0).toString(36)}`;
  }

  /** Ảnh cần tạo/tải ảnh thu nhỏ: chưa có, hoặc file đã đổi. */
  function thumbsNeeded(files, known) {
    return (files || []).filter((f) => {
      const k = known && known[f.local_id];
      return !k || !k.id || k.size !== f.size || k.mtime !== f.mtime;
    });
  }

  /** Danh sách album cho máy chủ ảnh: [{ album_id, base, dirs }]. */
  function albumRoots(published) {
    const out = [];
    for (const p of Object.values(published || {})) {
      for (const a of p.albums || []) {
        const dirs = [...(p.dirs?.selection || []), ...(p.dirs?.delivery || [])];
        if (a.id && p.base && dirs.length) out.push({ album_id: a.id, base: p.base, dirs });
      }
    }
    return out;
  }

  /** Kiểu link hiệu lực của một hợp đồng. */
  function effectiveMode(contractId, overrides, def) {
    const o = (overrides || []).find((x) => x.contract_id === contractId);
    return (o && o.link_mode) || def || "drive";
  }

  root.ProCore = { diskOf, isSsd, previewSize, acrCacheGb, recommend, albumDirs, publishFiles, signature, thumbsNeeded, albumRoots, effectiveMode };
})(typeof globalThis !== "undefined" ? globalThis : window);
