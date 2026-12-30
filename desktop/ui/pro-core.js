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
    // action: thao tác app tự làm; guide: các bước làm trong Lightroom/Photoshop
    // (Adobe không cho chỉnh từ ngoài) + nút mở app; folder: mở thư mục liên quan.
    const add = (id, level, area, title, detail, action, extra) => out.push({ id, level, area, title, detail, action: action || null, guide: null, folder: null, ...(extra || {}) });
    if (!info) return out;
    const has = (app) => !!info.apps?.some((a) => a.app === app);
    const lrPrefs = info.platform === "macos" ? "Lightroom Classic › Settings" : "Edit › Preferences";
    const psPrefs = info.platform === "macos" ? "Photoshop › Settings" : "Edit › Preferences";
    const guide = (app, steps) => ({ guide: { app: has(app) ? app : null, steps } });
    const win = info.platform === "windows";
    const ram = +info.ram_gb || 0;
    const gpus = info.gpus || [];
    const dedicated = gpus.filter((g) => DEDICATED.test(g.name || ""));
    const bestVram = Math.max(0, ...gpus.map((g) => +g.vram_mb || 0));
    const sysDisk = diskOf(win ? "C:" : "/", info.disks);

    // RAM
    if (ram && ram < 8) add("ram", "warn", "Máy", `RAM ${ram} GB — quá ít cho Lightroom`, "Lightroom Classic cần tối thiểu 8 GB, nên 16 GB trở lên. Bật Smart Preview khi chỉnh sửa để đỡ nặng.");
    else if (ram && ram < 16) add("ram", "warn", "Máy", `RAM ${ram} GB — nên dùng Smart Preview`, "Lightroom › Preferences › Performance: bật “Use Smart Previews instead of Originals for image editing”. Nâng lên 16–32 GB sẽ mượt hơn rõ.");
    if (ram && ram < 16) out[out.length - 1].guide = guide("lightroom", [
      `Trong Lightroom: ${lrPrefs} › tab Performance.`,
      "Bật “Use Smart Previews instead of Originals for image editing”.",
      "Ở Library, chọn ảnh của show đang làm › Library › Previews › Build Smart Previews.",
      "Đóng Preferences — không cần khởi động lại.",
    ]).guide;
    else if (ram) add("ram", "ok", "Máy", `RAM ${ram} GB`, ram >= 32 ? "Đủ cho Lightroom + Photoshop mở cùng lúc." : "Đủ dùng. Nếu hay mở cùng Photoshop, 32 GB sẽ thoải mái hơn.");

    // Card đồ hoạ
    if (dedicated.length) {
      add("gpu", "ok", "Lightroom", `Card đồ hoạ rời: ${dedicated[0].name}${dedicated[0].vram_mb ? ` (${gb(dedicated[0].vram_mb)} GB)` : ""}`,
        "Lightroom › Preferences › Performance › Use Graphics Processor: Auto (hoặc Custom bật cả 3 ô). Cập nhật driver card đồ hoạ bản mới (Studio Driver với NVIDIA).", null,
        guide("lightroom", [
          `Trong Lightroom: ${lrPrefs} › tab Performance.`,
          "Use Graphics Processor: chọn Auto. Nếu thấy chậm/lỗi hình: chọn Custom và bật cả 3 ô (display, image processing, export).",
          "Đóng rồi mở lại Lightroom để áp dụng.",
          "Cập nhật driver card đồ hoạ bản mới nhất (NVIDIA: chọn “Studio Driver”).",
        ]));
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
        apple ? "Use Graphics Processor: Auto." : `Lightroom › Preferences › Performance › Use Graphics Processor: Custom — chỉ bật “Use GPU for display”${bestVram && bestVram < 2048 ? " (card ít bộ nhớ, bật thêm dễ chậm hơn)" : ""}.`, null,
        guide("lightroom", apple
          ? [`Trong Lightroom: ${lrPrefs} › tab Performance.`, "Use Graphics Processor: chọn Auto.", "Đóng rồi mở lại Lightroom."]
          : [`Trong Lightroom: ${lrPrefs} › tab Performance.`, "Use Graphics Processor: chọn Custom.", "Chỉ bật ô “Use GPU for display”, tắt 2 ô còn lại.", "Đóng rồi mở lại Lightroom."]));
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
      const catDir = String(cat.path).replace(/[\\/][^\\/]*$/, "");
      if (ssd === false) add("catalog_disk", "warn", "Lightroom", "Catalog đang nằm trên ổ HDD", `Chuyển thư mục catalog (${cat.path}) sang ổ SSD — Lightroom đọc catalog + preview liên tục, ổ HDD là nguyên nhân giật lag hay gặp nhất. Ảnh gốc để HDD vẫn được.`, null, {
        folder: catDir,
        ...guide("lightroom", [
          "Đóng Lightroom.",
          `Chép CẢ thư mục catalog (${catDir}) — gồm file .lrcat và thư mục “… Previews.lrdata” — sang một thư mục trên ổ SSD.`,
          "Bấm đúp file .lrcat ở chỗ mới để mở Lightroom bằng catalog mới.",
          "Lightroom › File › Catalog Settings: kiểm tra Location là ổ SSD, ảnh hiển thị bình thường.",
          "Dùng vài ngày ổn rồi mới xoá thư mục catalog cũ trên HDD.",
        ]),
      });
      else if (ssd) add("catalog_disk", "ok", "Lightroom", "Catalog nằm trên ổ SSD", cat.path);
      if (cat.size_mb && cat.size_mb > 2048) add("catalog_size", "tip", "Lightroom", `Catalog nặng ${gb(cat.size_mb)} GB`, "File › Optimize Catalog mỗi tháng; tách catalog theo năm nếu quá lớn. Edit › Catalog Settings: đặt Back up catalog “Once a week, when exiting”.", null,
        guide("lightroom", [
          "Trong Lightroom: File › Optimize Catalog… › Optimize (mất vài phút, đừng tắt máy).",
          "Edit › Catalog Settings › tab General: Back up catalog = “Once a week, when Lightroom exits”.",
          "Catalog quá lớn: tách theo năm — chọn các show cũ › File › Export as Catalog… rồi xoá khỏi catalog hiện tại.",
        ]));
      if (cat.previews_mb && cat.previews_mb > 50 * 1024) add("previews", "tip", "Lightroom", `Bộ preview ${gb(cat.previews_mb)} GB`, "Library › Previews › Discard 1:1 Previews cho các show đã giao khách. Catalog Settings › Automatically Discard 1:1 Previews: After 30 Days.", null, {
        folder: catDir,
        ...guide("lightroom", [
          "Trong Lightroom (Library): chọn ảnh các show đã giao khách.",
          "Library › Previews › Discard 1:1 Previews › Discard.",
          "Edit › Catalog Settings › File Handling: Automatically Discard 1:1 Previews = “After 30 Days”.",
        ]),
      });
    } else if (info.apps?.some((a) => a.app === "lightroom")) {
      add("catalog_disk", "tip", "Lightroom", "Chưa đọc được vị trí catalog", "Mở Lightroom một lần rồi kiểm tra lại. Catalog nên đặt trên ổ SSD.", "open_lightroom");
    }

    // Preview chuẩn
    const ps = previewSize(info.screens);
    if (ps) add("preview", "tip", "Lightroom", `Standard Preview Size: ${ps} px (hoặc Auto)`, `Edit › Catalog Settings › File Handling: Standard Preview Size ${ps} px, Preview Quality Medium. Lúc nhập ảnh chọn Build Previews: Standard; chỉ dựng 1:1 khi cần soi nét.`, null,
      guide("lightroom", [
        `Trong Lightroom: ${info.platform === "macos" ? "Lightroom Classic" : "Edit"} › Catalog Settings › tab File Handling.`,
        `Standard Preview Size: ${ps} pixels (hoặc Auto). Preview Quality: Medium.`,
        "Lúc Import: khung File Handling › Build Previews: chọn Standard.",
        "Chỉ dựng 1:1 (Library › Previews › Build 1:1) khi cần soi nét.",
      ]));

    // Cache Camera Raw
    const ssdDisks = (info.disks || []).filter((d) => isSsd(d));
    const bestSsd = ssdDisks.sort((a, b) => (b.free_gb || 0) - (a.free_gb || 0))[0];
    const want = acrCacheGb(bestSsd ? bestSsd.free_gb || 0 : sysDisk ? sysDisk.free_gb || 0 : 0);
    const now = info.acr_cache?.size_mb ? ` Hiện dùng ${gb(info.acr_cache.size_mb)} GB.` : "";
    add("acr_cache", "tip", "Camera Raw", `Cache Camera Raw: ${want} GB${bestSsd ? ` trên ổ ${bestSsd.mount}` : ""}`,
      `Lightroom › Preferences › Performance › Camera Raw Cache Settings (Photoshop: Preferences › Camera Raw › Performance): Maximum Size ${want} GB, đặt trên ổ SSD.${now}`, null, {
        folder: info.acr_cache?.path || null,
        ...guide(has("lightroom") ? "lightroom" : "photoshop", has("lightroom") ? [
          `Trong Lightroom: ${lrPrefs} › tab Performance › mục Camera Raw Cache Settings.`,
          `Location: bấm Choose… chọn một thư mục trên ${bestSsd ? `ổ ${bestSsd.mount}` : "ổ SSD"}.`,
          `Maximum Size: ${want} GB.`,
          "Bấm Purge Cache nếu muốn dọn cache cũ ngay.",
        ] : [
          `Trong Photoshop: ${psPrefs} › Camera Raw… › Performance.`,
          `Camera Raw Cache: Maximum Size ${want} GB, Location trên ${bestSsd ? `ổ ${bestSsd.mount}` : "ổ SSD"}.`,
        ]),
      });

    // Photoshop
    if (info.apps?.some((a) => a.app === "photoshop")) {
      const scratch = ssdDisks.find((d) => !/^c:?$/i.test(String(d.mount || "")) && d.mount !== "/") || bestSsd;
      add("ps_memory", "tip", "Photoshop", "Photoshop: RAM 70–80%, scratch disk SSD",
        `Preferences › Performance: Memory Usage 70–80%, History States 20–30, Cache Levels 4–6. Scratch Disks: chọn ${scratch ? `ổ ${scratch.mount}` : "ổ SSD"} (ưu tiên ổ SSD không phải ổ hệ điều hành).`, null,
        guide("photoshop", [
          `Trong Photoshop: ${psPrefs} › Performance.`,
          "Memory Usage: kéo lên 70–80%.",
          "History States: 20–30. Cache Levels: 4–6.",
          `${psPrefs} › Scratch Disks: tích ${scratch ? `ổ ${scratch.mount}` : "một ổ SSD"} và đưa lên đầu danh sách.`,
          "Đóng rồi mở lại Photoshop để áp dụng.",
        ]));
    }

    // Dịch vụ Adobe (Windows)
    const auto = (info.services || []).filter((s) => s.start === "Automatic");
    if (win && auto.length) add("services", "tip", "Máy", `${auto.length} dịch vụ Adobe tự chạy cùng Windows`, `${auto.map((s) => s.name).join(", ")} — chuyển sang “chạy khi cần” cho máy khởi động nhẹ hơn. Cần quyền quản trị (Windows sẽ hỏi).`, "services_manual");

    // App nền đang chạy
    const bg = (info.running || []).filter((n) => !/lightroom/i.test(n));
    if (bg.length) add("bg", "tip", "Máy", `${bg.length} app nền Adobe đang chạy`, `${bg.join(", ")} — có thể tắt khi đang chỉnh ảnh (bật tự động ở mục “Khi mở Lightroom”).`, "kill_bg");

    if (state.watch === false && info.apps?.some((a) => a.app === "lightroom")) {
      add("watch", "tip", "Lightroom", "Tự tắt app nền khi mở Lightroom", "Bật ở mục “Khi mở Lightroom” bên dưới: chờ Lightroom nhận bản quyền xong rồi mới tắt.", "watch_on");
    }
    const order = { warn: 0, tip: 1, ok: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  // ─── Album từ máy studio ───────────────────────────────────────────────────
  const THUMB_EXTS = ["jpg", "jpeg", "png"];
  /** Loại file cho khách xem trong album lấy từ máy: "jpg" | "raw" | "both". */
  /** Cài đặt nhanh album: chỉ lấy mục studio vừa đổi so với bản đang có (mục khác
   *  có thể vừa sửa trên web). Trả null = không đổi gì, { error } = nhập sai. */
  function settingsDiff(a, form) {
    const out = {};
    const title = String(form.title ?? "").trim();
    if (!title) return { error: "Tên album không được để trống." };
    if (title !== a.title) out.title = title;
    if (!a.delivery) {
      const s = String(form.limit ?? "").trim();
      if (s && !/^\d{1,6}$/.test(s)) return { error: "Số ảnh tối đa phải là số, để trống là không giới hạn." };
      const n = Number(s) || null;
      if (n && n > 100000) return { error: "Số ảnh tối đa lớn quá (nhiều nhất 100.000)." };
      if (n !== (a.selectionLimit || null)) out.selectionLimit = n;
    }
    if (form.download !== a.download) out.download = form.download;
    if (form.published !== a.published) out.published = form.published;
    if (a.canWatermark) {
      if (form.watermark !== a.watermark) out.watermark = form.watermark;
      const wt = String(form.watermarkText ?? "").trim();
      // Vừa bật thì ghi luôn chữ đang hiện (có thể mới là tên studio gợi ý, chưa lưu).
      if (form.watermark && (wt !== (a.watermarkText || "") || !a.watermark)) out.watermarkText = wt;
    }
    const pw = String(form.password ?? "").trim();
    if (form.removePassword) { if (a.hasPassword) out.password = null; }
    else if (pw) {
      if (new TextEncoder().encode(pw).length > 72) return { error: "Mật khẩu dài quá." };
      out.password = pw;
    }
    return Object.keys(out).length ? out : null;
  }

  const cleanKinds = (v) => (v === "raw" || v === "both" ? v : "jpg");
  const viewKindOk = (f, kinds) => {
    const k = cleanKinds(kinds);
    if (f.kind === "raw") return k !== "jpg";
    return k !== "raw" && f.kind === "photo" && THUMB_EXTS.includes(ext(f.name));
  };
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
   * Ảnh để đăng: scans = [{ dir: "Photo/JPG Goc", role, files: [{ name, rel?, kind, size, mtime_ms, path }] }].
   * Bỏ file đang chép dở (sửa < settleMs), bỏ file ẩn; thumbMode lấy loại file
   * studio chọn cho khách xem (`kinds`): "jpg" (mặc định, JPG/PNG) | "raw" | "both".
   * Quét cả thư mục con (scan.rootName có giá trị): mỗi thư mục con cấp 1 là
   * một MỤC của album (như thư mục con trên Drive); ảnh nằm ngay thư mục gốc vào
   * mục mang tên thư mục gốc. Không có thư mục con nào → album một mục (section null).
   */
  function publishFiles(scans, { thumbMode = false, kinds = "jpg", now = Date.now(), settleMs = 60_000, skips = {} } = {}) {
    const out = [];
    const skip = (why) => { skips[why] = (skips[why] || 0) + 1; };
    const stem = (r) => r.replace(/\.[^./]+$/, "").toLowerCase();
    const seen = new Set();
    const natural = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true });
    for (const s of scans || []) {
      const relOf = (f) => String(f.rel || f.name || "").replace(/\\/g, "/");
      const files = (s.files || []).slice().sort((a, b) => {
        const ra = relOf(a), rb = relOf(b);
        const da = ra.includes("/") ? 1 : 0, db = rb.includes("/") ? 1 : 0;
        return da - db || natural(ra, rb); // ảnh ở gốc trước, rồi từng thư mục con theo tên
      });
      const viewable = new Set(files.filter((f) => viewKindOk(f, "jpg")).map((f) => stem(relOf(f))));
      const grouped = s.rootName != null && files.some((f) => relOf(f).includes("/"));
      for (const f of files) {
        const rel = relOf(f);
        if (!f.name || rel.split("/").some((p) => !p || p.startsWith(".") || p.startsWith("~"))) continue;
        // Ngày sửa ở tương lai (máy ảnh / máy khác sai giờ) không phải là đang chép.
        const age = now - (+f.mtime_ms || 0);
        const fresh = !f.settled && age < settleMs && age > -settleMs;
        const okKind = thumbMode ? viewKindOk(f, kinds) : f.kind === "photo" || f.kind === "video";
        if (!okKind) {
          // Chỉ đếm ảnh studio có thể tưởng là đã lên (RAW có JPG cùng tên thì không tính).
          if (thumbMode && f.kind === "raw" && !viewable.has(stem(rel))) skip("raw");
          else if (thumbMode && f.kind === "photo" && cleanKinds(kinds) !== "raw") skip("type");
          continue;
        }
        if (fresh) { skip("fresh"); continue; }
        const local_id = `${s.dir}/${rel}`;
        if (seen.has(local_id.toLowerCase())) continue;
        seen.add(local_id.toLowerCase());
        const section = grouped ? (rel.includes("/") ? rel.split("/")[0] : s.rootName || "Ảnh") : null;
        out.push({ local_id, role: s.role, name: f.name, path: f.path, size: +f.size || 0, mtime: +f.mtime_ms || 0, section });
      }
    }
    return out;
  }

  /**
   * Khớp sổ ảnh nhỏ (`known`: local_id → { id, size, mtime }) với file vừa quét, để
   * đổi tên thư mục con / tên file / đổi ổ đĩa KHÔNG bị coi là ảnh mới (tải lại =
   * ảnh cũ bị xoá khỏi album kèm lượt chọn của khách).
   *  - cùng đường dẫn, cùng cỡ, giờ lệch do định dạng ổ (≤ 2 giây, hoặc tròn giờ),
   *    hoặc studio vừa đổi thư mục (`moved`) → vẫn là ảnh cũ;
   *  - đường dẫn mới: tìm ảnh cũ vừa mất cùng tên + cỡ, rồi cùng cỡ + giờ sửa
   *    (đổi tên file). Chỉ nhận khi khớp DUY NHẤT và cùng vai (chọn / giao).
   * Trả { known, lost: { vai: số ảnh cũ } } — vai có ảnh cũ mà không khớp ảnh nào.
   */
  function matchKnown(known, files, scans, moved) {
    const out = {};
    const roles = [...new Set((scans || []).map((s) => s.role))];
    const roleOf = (id) => ((scans || []).find((s) => id.startsWith(s.dir + "/")) || {}).role || (roles.length === 1 ? roles[0] : null);
    const near = (a, b) => { const d = Math.abs(a - b); const h = d % 3600e3; return d <= 2000 || (d <= 14 * 3600e3 + 2000 && (h <= 2000 || h >= 3600e3 - 2000)); };
    const take = (f, v) => { const { section: _old, ...rest } = v; out[f.local_id] = { ...rest, size: f.size, mtime: f.mtime, ...(f.section ? { section: f.section } : {}) }; };
    const on = new Set(files.map((f) => f.local_id));
    let fresh = [];
    for (const f of files) {
      const v = known[f.local_id];
      if (v && v.size === f.size && (moved || near(v.mtime, f.mtime))) take(f, v);
      else if (v) out[f.local_id] = v; // file đã sửa → tải lại như thường
      else fresh.push(f);
    }
    let gone = Object.entries(known).filter(([id, v]) => !on.has(id) && v && v.id && v.id !== "cache").map(([id, v]) => ({ id, v, role: roleOf(id) }));
    const base = (p) => p.split("/").pop().toLowerCase();
    const pass = (keyOf, same) => {
      const group = (list, get) => { const m = new Map(); for (const x of list) { const k = get(x); m.set(k, [...(m.get(k) || []), x]); } return m; };
      const g = group(gone, (x) => keyOf(x.role, x.id, x.v.size));
      const used = new Set();
      for (const [k, fs] of group(fresh, (f) => keyOf(f.role, f.local_id, f.size))) {
        for (const f of fs) {
          const hit = (g.get(k) || []).filter((x) => !used.has(x) && same(x.v, f));
          if (hit.length !== 1 || fs.filter((y) => same(hit[0].v, y)).length !== 1) continue;
          used.add(hit[0]);
          take(f, hit[0].v);
        }
      }
      gone = gone.filter((x) => !used.has(x));
      fresh = fresh.filter((f) => !out[f.local_id]);
    };
    pass((r, id, size) => `${r}|${base(id)}|${size}`, (v, f) => near(v.mtime, f.mtime));
    if (moved) pass((r, id, size) => `${r}|${base(id)}|${size}`, () => true);
    pass((r, _id, size) => `${r}|${size}`, (v, f) => Math.abs(v.mtime - f.mtime) <= 2000);
    const lost = {};
    for (const r of roles) {
      const old = Object.entries(known).filter(([id, v]) => v && v.id && v.id !== "cache" && roleOf(id) === r).length;
      if (old && !files.some((f) => f.role === r && out[f.local_id])) lost[r] = old;
    }
    return { known: out, lost };
  }

  /** Vì sao ảnh nhỏ chưa tải lên được (lỗi Drive / lỗi đọc ảnh) → tiếng Việt. */
  function uploadWhy(e) {
    const s = String(e || "");
    if (/quota.*exceeded|storageQuota/i.test(s) && !/rate/i.test(s)) return "Google Drive của mstudo đã đầy — báo quản trị mstudo";
    if (/rate|HTTP 429/i.test(s)) return "Google đang giới hạn tốc độ, thử lại sau ít phút";
    if (/HTTP 40[13]|http_40[13]|permission|auth/i.test(s)) return "Drive của mstudo từ chối — báo quản trị mstudo";
    if (/network|sending request|timed? ?out|dns|connect|http_5|HTTP 5/i.test(s)) return "lỗi mạng khi tải ảnh nhỏ";
    if (/decod|format|unsupported|Invalid|bad_file|corrupt|no_preview|EOF|marker|color/i.test(s)) return "file ảnh hỏng hoặc kiểu JPG lạ, xuất lại ảnh";
    return s || "không rõ lý do";
  }

  /** Câu báo ảnh trong thư mục mà KHÔNG lên album, kèm lý do. */
  function skipNote(k = {}) {
    const t = [
      k.fresh && `${k.fresh} ảnh đang chép dở (app tự thêm sau ít phút)`,
      k.raw && `${k.raw} ảnh chỉ có file RAW (muốn lên thì chọn thêm RAW ở “Loại file…” hoặc “Thư mục…”)`,
      k.type && `${k.type} ảnh loại chưa hỗ trợ (HEIC, TIF…) — xuất ra JPG`,
      k.copy && `${k.copy} file trong thư mục chép ảnh khách chọn`,
    ].filter(Boolean);
    return t.length ? `Chưa lên album: ${t.join("; ")}.` : "";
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
  /**
   * Gốc thư mục cho máy chủ ảnh: mỗi album × mỗi gốc của mục đã đăng.
   * Mục mới: { roots: [{ base, dirs } | { base, mount }] }. Mục cũ (≤ 1.4.0):
   * { base, dirs: { selection, delivery } }.
   */
  function albumRoots(published) {
    const out = [];
    for (const p of Object.values(published || {})) {
      const roots = p.roots || (p.base ? [{ base: p.base, dirs: [...(p.dirs?.selection || []), ...(p.dirs?.delivery || [])] }] : []);
      for (const a of p.albums || []) {
        if (!a.id) continue;
        for (const r of roots) {
          if (!r.base) continue;
          if (r.mount) out.push({ album_id: a.id, base: r.base, dirs: [], mount: r.mount });
          else if (r.dirs && r.dirs.length) out.push({ album_id: a.id, base: r.base, dirs: r.dirs, mount: null });
        }
      }
    }
    return out;
  }

  /** Tên "thư mục ảo" trong link ảnh cho thư mục studio tự chọn. */
  const MOUNT = { selection: "_chon", delivery: "_giao", folder: "_anh" };

  /**
   * Thư mục cần quét của một hợp đồng: thư mục tự chọn (custom) đè thư mục theo
   * cây hợp đồng cho từng vai. → { scans: [{ abs, dir, role }], roots }.
   */
  function contractSources({ tree, thumbMode, base, custom, join }) {
    const dirs = albumDirs(tree, thumbMode);
    const scans = [];
    const roots = [];
    const defDirs = [];
    for (const role of ["selection", "delivery"]) {
      const own = custom && custom[role];
      if (own) {
        // Thư mục tự chọn: lấy cả thư mục con — mỗi thư mục con là một mục album.
        scans.push({ abs: own, dir: MOUNT[role], role, sub: true });
        roots.push({ base: own, mount: MOUNT[role] });
      } else if (base) {
        for (const d of dirs[role]) {
          scans.push({ abs: join(base, ...d.split("/")), dir: d, role });
          defDirs.push(d);
        }
      }
    }
    if (base && defDirs.length) roots.unshift({ base, dirs: defDirs });
    return { scans, roots };
  }

  /**
   * Tiến trình cả việc khi chạy nhiều đợt: đổi tiến trình của đợt đang chạy
   * (done/bytes tính từ 0 mỗi đợt) thành tiến trình chung; `next` cộng dồn đợt vừa xong.
   */
  function overallProgress(total, totalBytes, now = Date.now) {
    let doneBase = 0, bytesBase = 0;
    return {
      t0: now(),
      map(p) {
        return {
          done: Math.min(total, doneBase + (Number(p.done) || 0)),
          total,
          bytes: Math.min(totalBytes, bytesBase + (Number(p.bytes) || 0)),
          total_bytes: totalBytes,
          current: p.current || "",
        };
      },
      next(n, bytes) { doneBase += n; bytesBase += bytes; },
    };
  }

  /**
   * Đăng dần trong lúc chuẩn bị ảnh: gọi `fn` ở đợt đầu (album hiện ngay) rồi tối
   * đa mỗi `everyMs` một lần — album 2.600 ảnh không phải gọi máy chủ 50 lần.
   * Lượt cuối (đủ ảnh) do nơi gọi tự đăng. Trả kết quả của `fn` (ghi chú tiến trình).
   */
  function livePublisher(fn, everyMs = 20_000, now = Date.now) {
    let last = 0, note;
    const run = async (known, left) => {
      if (last && now() - last < everyMs) return note;
      last = now();
      note = await fn(known, left);
      return note;
    };
    run.fired = () => last > 0;
    return run;
  }

  /**
   * Hàng đợi đăng album: MỖI LÚC MỘT album (hai lượt cùng chạy sẽ đăng trùng ảnh),
   * album thêm sau tự chạy khi album trước xong — kể cả khi album trước lỗi / bị dừng.
   * `add` cùng `key` đang chờ sẵn → dùng chung lượt đó. `drop` = bỏ khỏi hàng chờ
   * (lời hứa của lượt đó trả về undefined).
   */
  function publishQueue(notify = () => {}) {
    // Vẽ giao diện hỏng không được làm kẹt hàng đợi.
    const onChange = () => { try { notify(); } catch (e) { console.warn("hàng đợi đăng album", e); } };
    const waiting = [];
    let cur = null;
    const pump = async () => {
      while (waiting.length) {
        cur = waiting.shift();
        onChange();
        try { cur.resolve(await cur.fn()); } catch (e) { cur.reject(e); }
        // Không nhường lượt ở đây: album kế nhận chỗ ngay, lượt tự đăng không chen vào được.
      }
      cur = null;
      onChange();
    };
    return {
      add(key, label, fn) {
        const same = waiting.find((j) => j.key === key);
        if (same) return same.promise;
        const job = { key, label, fn };
        job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
        waiting.push(job);
        if (cur) onChange(); else pump();
        return job.promise;
      },
      drop(key) {
        const i = waiting.findIndex((j) => j.key === key);
        if (i < 0) return false;
        waiting.splice(i, 1)[0].resolve(undefined);
        onChange();
        return true;
      },
      /** "run" = đang đăng, "wait" = đang chờ, "" = không có trong hàng. */
      state: (key) => (waiting.some((j) => j.key === key) ? "wait" : cur && cur.key === key ? "run" : ""),
      busy: () => !!cur,
      waiting: () => waiting.length,
    };
  }

  /** Kiểu link hiệu lực của một hợp đồng. */
  function effectiveMode(contractId, overrides, def) {
    const o = (overrides || []).find((x) => x.contract_id === contractId);
    return (o && o.link_mode) || def || "drive";
  }

  root.ProCore = { diskOf, isSsd, previewSize, acrCacheGb, recommend, albumDirs, cleanKinds, settingsDiff, publishFiles, matchKnown, uploadWhy, skipNote, signature, thumbsNeeded, albumRoots, effectiveMode, contractSources, overallProgress, livePublisher, publishQueue, MOUNT };
})(typeof globalThis !== "undefined" ? globalThis : window);
