/* MStudo Desktop — CÔNG CỤ ẢNH (chạy ngay trên máy, không tốn tài nguyên máy chủ):
 *   - Chép ảnh từ thẻ nhớ (tự chọn: hỏi khi cắm thẻ; xếp theo ngày chụp, tách JPG/RAW/Video,
 *     kiểm tra lại sau khi chép, sao lưu sang ổ thứ hai, gợi ý thư mục hợp đồng).
 *   - Lọc ảnh theo tên (album khách chọn trên mstudo hoặc dán tên) — chỉ CHÉP.
 *   - Xuất JPG từ RAW (lấy JPG nhúng sẵn, không nén lại).
 *
 * Nạp SAU app.js, dùng chung các hàm của nó (invoke, cfg, join, SEP, dialog,
 * choose, apiJson, getPlan…). Phần tính toán thuần nằm ở tools-core.js (có test).
 */
(() => {
  const T = window.ToolsCore;
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ─── Cấu hình ──────────────────────────────────────────────────────────────
  cfg.card = Object.assign({ root: "", backup: "", verify: true, ask: false, suggest: true }, cfg.card || {});
  // Từ 1.5.0 “Hỏi khi cắm thẻ nhớ” mặc định TẮT. Bản cũ lưu sẵn ask = true dù studio
  // chưa từng bật → tắt một lần; sau đó studio tự bật thì giữ nguyên.
  if (!cfg.card.askReset) { cfg.card.ask = false; cfg.card.askReset = 1; }
  cfg.tools = cfg.tools || {};
  saveCfg();

  // Thư mục các công cụ được phép đọc/ghi (Rust chặn mọi đường dẫn ngoài đây).
  const extraRoots = new Set();
  window.toolRoots = () => [
    cfg.card.root, cfg.card.backup, cfg.tools.filterSrc, cfg.tools.filterDest, cfg.tools.rawSrc, cfg.tools.rawDest,
    ...extraRoots,
  ].filter(Boolean);
  async function allow(...paths) {
    for (const p of paths) if (p) extraRoots.add(p);
    await syncRoots();
  }
  const pickFolder = (title) => invoke("pick_folder", { title }).catch(() => null);
  const under = (p, root) => {
    const n = (x) => String(x || "").replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
    return !!root && (n(p) === n(root) || n(p).startsWith(n(root) + "/"));
  };

  // ─── Một việc chạy mỗi lúc + thanh tiến trình ──────────────────────────────
  let running = null; // { task, ui, startedAt }
  window.toolsBusy = () => !!running;

  function progressUI(prefix) {
    const box = $(prefix + "Progress");
    const set = (id, v) => { const el = $(prefix + id); if (el) el.textContent = v; };
    return {
      show(title) {
        box.classList.remove("hidden");
        set("ProgTitle", title); set("ProgPct", ""); set("ProgMeta", "");
        $(prefix + "ProgFill").style.width = "0%";
      },
      update(p, startedAt) {
        const frac = p.total_bytes ? Math.min(1, p.bytes / p.total_bytes) : p.total ? p.done / p.total : 0;
        const pct = Math.round(frac * 100);
        $(prefix + "ProgFill").style.width = pct + "%";
        set("ProgPct", pct + "%");
        const secs = (Date.now() - startedAt) / 1000;
        const speed = secs > 1 && p.bytes ? p.bytes / secs : 0;
        const eta = speed ? (p.total_bytes - p.bytes) / speed : 0;
        set("ProgMeta", [`${p.done}/${p.total} file`, speed ? fmtBytes(speed) + "/s" : "", eta > 1 ? "còn khoảng " + fmtDuration(eta) : "", p.current || ""]
          .filter(Boolean).join(" · "));
      },
      hide() { box.classList.add("hidden"); },
    };
  }

  if (window.__TAURI__?.event) {
    window.__TAURI__.event.listen("media-progress", (ev) => {
      const p = ev.payload || {};
      if (running && p.task === running.task) running.ui.update(p, running.startedAt);
    }).catch(() => {});
  }

  /** Chạy lệnh chép/xuất của Rust, hiện tiến trình. Trả kết quả từng file. */
  async function runTask(task, ui, title, cmd, args) {
    running = { task, ui, startedAt: Date.now() };
    ui.show(title);
    try {
      return await invoke(cmd, { task, ...args });
    } finally {
      running = null;
      ui.hide();
    }
  }
  for (const id of ["cardCancel", "filterCancel", "rawCancel"]) {
    const b = $(id);
    if (b) b.onclick = () => invoke("media_cancel").catch(() => {});
  }

  const countBy = (results) => {
    const c = { copied: 0, existed: 0, error: 0, cancelled: 0 };
    for (const r of results) {
      if (r.status === "error" && r.error === "cancelled") c.cancelled++;
      else c[r.status] = (c[r.status] || 0) + 1;
    }
    return c;
  };
  const ERR_VI = {
    verify_failed: "bản chép khác bản gốc (thẻ hoặc ổ có lỗi)",
    no_preview: "không có ảnh JPG nhúng",
    size_mismatch: "chép thiếu dữ liệu",
    too_many_duplicates: "quá nhiều file trùng tên",
  };
  const errText = (e) => ERR_VI[e] || e;
  function errorList(results, max = 10) {
    const errs = results.filter((r) => r.status === "error" && r.error !== "cancelled");
    if (!errs.length) return "";
    return `<div class="err">${errs.length} file lỗi:</div><ul>${errs.slice(0, max)
      .map((r) => `<li class="err">${esc(T.baseName(r.src))}: ${esc(errText(r.error))}</li>`).join("")}${errs.length > max ? `<li>… và ${errs.length - max} file khác</li>` : ""}</ul>`;
  }
  function showResult(id, html, openPath) {
    const el = $(id);
    el.innerHTML = html + (openPath ? `<div style="margin-top:10px"><button class="btn small" data-open="${esc(openPath)}">Mở thư mục</button></div>` : "");
    el.classList.remove("hidden");
    const b = el.querySelector("[data-open]");
    if (b) b.onclick = () => invoke("open_folder", { path: b.dataset.open }).catch(() => say("Không mở được thư mục (có thể chưa có file nào)."));
  }

  // ─── Menu trái ─────────────────────────────────────────────────────────────
  const TITLES = { sync: "Đồng bộ & sao lưu", drive: "Google Drive", card: "Chép ảnh từ thẻ nhớ", filter: "Lọc ảnh theo tên", raw: "Xuất JPG từ RAW", adobe: "Tối ưu phần mềm Adobe", local: "Album từ máy studio" };
  const entered = new Set();
  function go(page) {
    for (const p of Object.keys(TITLES)) $("page-" + p)?.classList.toggle("hidden", p !== page);
    document.querySelectorAll(".side-item[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
    $("contentTitle").textContent = TITLES[page] || "";
    if (page === "card") refreshCards();
    if (page === "filter" && !entered.has("filter")) { loadAlbums(); checkPicks(); }
    if (page === "raw") fillContracts();
    if (window.onPageEnter) window.onPageEnter(page, !entered.has(page)); // pro.js: Adobe, album từ máy
    entered.add(page);
  }
  window.goPage = go;
  document.querySelectorAll(".side-item[data-page]").forEach((b) => { b.onclick = () => go(b.dataset.page); });

  /** Danh sách hợp đồng (đã sẵn sàng tạo thư mục) — dùng chung với đồng bộ Drive. */
  async function contractsList() {
    if (!_driveList.list.length && cfg.token) {
      try { await refreshDriveList(false); } catch { /* mất mạng → danh sách rỗng */ }
    }
    return _driveList.list;
  }

  /** Thư mục trên máy của hợp đồng + đích cho từng loại file. */
  async function contractFolders(c) {
    if (!cfg.mediaDir) throw new Error("Chưa chọn thư mục gốc ảnh/video của hợp đồng (trang Google Drive).");
    const plan = await getPlan(c.id, planKey(c), true);
    if (plan.skip) throw new Error(driveSkipReason(plan.skip));
    const base = join(cfg.mediaDir, ...(plan.pathSegments || []));
    const t = T.contractTargets(plan.tree);
    const abs = (rel) => (rel ? join(base, rel) : null);
    return { base, photo: abs(t.photo), raw: abs(t.raw), video: abs(t.video) };
  }
  /** Hộp thoại nhỏ có nội dung tự dựng (cùng kiểu với dialog() của app). */
  // onOk (tuỳ chọn): chạy khi bấm nút chính, trả false thì giữ hộp thoại mở.
  function formModal(title, body, okText, onOk) {
    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.className = "dmodal-overlay msgbox";
      ov.innerHTML = `<div class="dmodal"><div class="dmodal-head"><div class="dmodal-title">${esc(title)}</div></div><div class="dmodal-body form-modal"></div><div class="msgbox-actions"><button class="btn" data-x="0">Huỷ</button><button class="btn primary" data-x="1">${esc(okText)}</button></div></div>`;
      ov.querySelector(".form-modal").appendChild(body);
      document.body.appendChild(ov);
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); close(false); } };
      const close = (v) => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
      document.addEventListener("keydown", onKey, true);
      ov.querySelector('[data-x="0"]').onclick = () => close(false);
      const okBtn = ov.querySelector('[data-x="1"]');
      okBtn.onclick = async () => {
        if (!onOk) return close(true);
        okBtn.disabled = true;
        try { if (await onOk()) close(true); } finally { okBtn.disabled = false; }
      };
      ov.onclick = (e) => { if (e.target === ov) close(false); };
    });
  }

  /** Bật/tắt nhóm nút chọn một (.seg); trả hàm đọc giá trị đang chọn. */
  function segButtons(el, value, onChange) {
    let cur = value;
    const btns = [...el.querySelectorAll("button[data-v]")];
    const paint = () => btns.forEach((b) => b.classList.toggle("active", b.dataset.v === cur));
    btns.forEach((b) => { b.type = "button"; b.onclick = () => { cur = b.dataset.v; paint(); if (onChange) onChange(cur); }; });
    paint();
    return () => cur;
  }

  const contractLabel = (c) => [c.code, c.client_name, c.event_date ? T.viDate(String(c.event_date).slice(0, 10)) : ""].filter(Boolean).join(" · ");
  // Cho pro.js (Tối ưu Adobe, Album từ máy studio) dùng chung.
  window.toolsShared = { progressUI, runTask, contractsList, contractFolders, contractLabel, esc, allow, countBy, errorList, showResult, pickFolder, formModal, segButtons,
    gatherPicks: (a) => gatherPicks(a, false), isPickCopy: (path, root) => T.isPickCopy(path, root, cfg.pickDests) };

  // ═══ CHÉP ẢNH TỪ THẺ NHỚ ═══════════════════════════════════════════════════
  const cardUI = progressUI("card");
  const IMPORTED_KEY = "cardImported";
  const IMPORTED_KEEP_MS = 120 * 24 * 3600 * 1000;
  function loadImported() {
    try { return JSON.parse(localStorage.getItem(IMPORTED_KEY) || "{}"); } catch { return {}; }
  }
  function saveImported(map) {
    const now = Date.now();
    let entries = Object.entries(map).filter(([, t]) => now - t < IMPORTED_KEEP_MS);
    if (entries.length > 40000) entries = entries.sort((a, b) => b[1] - a[1]).slice(0, 40000);
    try { localStorage.setItem(IMPORTED_KEY, JSON.stringify(Object.fromEntries(entries))); } catch { /* đầy → bỏ qua; file đã có ở đích vẫn được nhận ra */ }
  }

  function renderCardSettings() {
    $("cardRoot").textContent = cfg.card.root || "Chưa chọn thư mục";
    $("cardBackup").textContent = cfg.card.backup || "Không sao lưu";
    $("cardVerify").checked = !!cfg.card.verify;
    $("cardAsk").checked = !!cfg.card.ask;
    $("cardSuggest").checked = !!cfg.card.suggest;
  }
  for (const [id, key] of [["cardVerify", "verify"], ["cardAsk", "ask"], ["cardSuggest", "suggest"]]) {
    $(id).onchange = () => { cfg.card[key] = $(id).checked; saveCfg(); };
  }
  let cards = [];
  const onCard = (p) => cards.some((c) => under(p, c.path));
  $("cardPickRoot").onclick = async () => {
    const p = await pickFolder("Chọn thư mục gốc lưu ảnh từ thẻ nhớ");
    if (!p) return;
    if (onCard(p)) return say("Thư mục lưu phải nằm NGOÀI thẻ nhớ.", "Chọn thư mục");
    cfg.card.root = p; saveCfg(); syncRoots(); renderCardSettings();
  };
  $("cardPickBackup").onclick = async () => {
    const p = await pickFolder("Chọn thư mục sao lưu (nên ở ổ khác)");
    if (!p) return;
    if (onCard(p)) return say("Thư mục sao lưu phải nằm NGOÀI thẻ nhớ.", "Chọn thư mục");
    if (cfg.card.root && (under(p, cfg.card.root) || under(cfg.card.root, p))) return say("Thư mục sao lưu phải khác thư mục lưu chính (và không nằm trong nhau).", "Chọn thư mục");
    cfg.card.backup = p; saveCfg(); syncRoots(); renderCardSettings();
  };
  $("cardClearBackup").onclick = () => { cfg.card.backup = ""; saveCfg(); syncRoots(); renderCardSettings(); };

  async function refreshCards() {
    try { cards = await invoke("list_cards"); } catch { cards = []; }
    const box = $("cardList");
    if (!cards.length) { box.innerHTML = `<p class="muted">Chưa thấy thẻ nhớ nào (ổ có thư mục DCIM). Cắm thẻ rồi bấm “Tìm lại”.</p>`; return; }
    box.innerHTML = cards.map((c, i) => `<div class="item"><div><div class="item-title">${esc(c.label)}</div><div class="muted">${esc(c.path)}</div></div><button class="btn small primary" data-card="${i}">Chép ảnh</button></div>`).join("");
    box.querySelectorAll("[data-card]").forEach((b) => { b.onclick = () => startImport(cards[+b.dataset.card].path, cards[+b.dataset.card].label); });
  }
  $("cardRefresh").onclick = refreshCards;
  $("cardPickManual").onclick = async () => {
    const p = await pickFolder("Chọn thẻ nhớ hoặc thư mục DCIM");
    if (p) startImport(p, T.baseName(p.replace(/[\\/]+$/, "")) || p);
  };

  if (window.__TAURI__?.event) {
    window.__TAURI__.event.listen("card-inserted", async (ev) => {
      const c = ev.payload || {};
      await refreshCards();
      if (!cfg.token || !cfg.card.ask || running || !c.path) return;
      invoke("show_window").catch(() => {});
      go("card");
      startImport(c.path, c.label || c.path);
    }).catch(() => {});
  }

  const describe = (g) => [g.photos && `${g.photos} ảnh`, g.raws && `${g.raws} RAW`, g.videos && `${g.videos} video`].filter(Boolean).join(", ") || `${g.files.length} file`;
  function sumGroups(groups) {
    const s = { date: "", files: [], photos: 0, raws: 0, videos: 0, bytes: 0 };
    for (const g of groups) { s.files.push(...g.files); s.photos += g.photos; s.raws += g.raws; s.videos += g.videos; s.bytes += g.bytes; }
    return s;
  }

  async function startImport(cardPath, label) {
    if (running) return say("Đang có một đợt chép/xuất khác chạy — chờ xong rồi thử lại.", "Chép ảnh từ thẻ nhớ");
    $("cardResult").classList.add("hidden");
    await allow(cardPath);
    cardUI.show(`Đang đọc thẻ ${label}…`);
    let files;
    try {
      files = await invoke("media_scan", { path: cardPath, recursive: true, withMeta: true });
    } catch (e) {
      cardUI.hide();
      return say("Không đọc được thẻ nhớ: " + (e.message || e), "Chép ảnh từ thẻ nhớ");
    } finally {
      cardUI.hide();
    }
    const imported = loadImported();
    const { groups, skipped } = T.groupCard(T.cardFilter(files), new Set(Object.keys(imported)));
    if (!groups.length) {
      return say(skipped ? `Thẻ ${label}: cả ${skipped} file đã được chép ở lần trước.` : `Thẻ ${label} không có ảnh hay video.`, "Chép ảnh từ thẻ nhớ");
    }

    // 1) Có ảnh ngày cũ → hỏi chép tất cả hay chỉ hôm nay.
    const today = T.localToday();
    const todayGroups = groups.filter((g) => g.date === today);
    let chosen = groups;
    if (groups.length > todayGroups.length) {
      const lines = groups.map((g) => `• ${T.viDate(g.date)}${g.date === today ? " (hôm nay)" : ""}: ${describe(g)}`).join("\n");
      const idx = todayGroups.length
        ? await choose(`Thẻ ${label} có ảnh của ${groups.length} ngày chưa chép:\n${lines}\n\nChép tất cả, hay chỉ ảnh chụp hôm nay?`, ["Chép tất cả", "Chỉ hôm nay"], "Có ảnh ngày cũ trên thẻ")
        : await choose(`Thẻ ${label} không có ảnh chụp hôm nay, nhưng còn ảnh ngày cũ chưa chép:\n${lines}\n\nChép các ảnh này?`, ["Chép tất cả"], "Có ảnh ngày cũ trên thẻ");
      if (idx < 0) return;
      chosen = idx === 0 ? groups : todayGroups;
    }

    // 2) Chép vào đâu: thư mục mặc định (theo ngày) hay thư mục khác.
    const all = sumGroups(chosen);
    let root = cfg.card.root;
    let mode = "default";
    const what = `${describe(all)} (${fmtBytes(all.bytes)})`;
    if (root && onCard(root)) root = "";
    if (root) {
      const first = T.joinPath(SEP, root, ...T.dateFolder(chosen[0].date));
      const idx = await choose(`Chép ${what} vào:\n${first}${chosen.length > 1 ? `\n(và ${chosen.length - 1} ngày khác, mỗi ngày một thư mục)` : ""}`,
        ["Đồng ý", "Chọn thư mục khác"], "Chép ảnh từ thẻ nhớ");
      if (idx < 0) return;
      if (idx === 1) mode = "custom";
    }
    if (!root || mode === "custom") {
      const p = await pickFolder("Chọn thư mục để chép ảnh vào");
      if (!p) return;
      if (onCard(p) || under(p, cardPath)) return say("Thư mục lưu phải nằm NGOÀI thẻ nhớ.", "Chép ảnh từ thẻ nhớ");
      if (!root) {
        const asDefault = await choose(`Dùng thư mục này làm thư mục gốc mặc định cho các lần cắm thẻ sau?\n${p}\n\nẢnh sẽ được xếp: năm / tháng / ngày / Photo (JPG, RAW) / Video.`,
          ["Dùng làm mặc định", "Chỉ lần này"], "Thư mục mặc định");
        if (asDefault < 0) return;
        if (asDefault === 0) { cfg.card.root = p; saveCfg(); renderCardSettings(); mode = "default"; } else mode = "custom";
      }
      root = p;
    }

    // 3) Bản sao lưu (hỏi mỗi lần nếu đã cài thư mục sao lưu).
    let backup = "";
    if (cfg.card.backup && mode === "default" && !onCard(cfg.card.backup)) {
      const b = await choose(`Chép thêm một bản sao lưu vào:\n${cfg.card.backup}?`, ["Có, chép thêm bản sao lưu", "Không"], "Sao lưu", "");
      if (b === 0) backup = cfg.card.backup;
    }

    // 4) Chép.
    const jobs = T.cardJobs(chosen, { sep: SEP, root, mode });
    await allow(root, backup);
    const fileBySrc = new Map(all.files.map((f) => [f.path, f]));
    let results = [];
    let backupResults = [];
    try {
      results = await runTask("card", cardUI, `Đang chép ${jobs.length} file từ thẻ ${label}…`, "media_copy",
        { jobs: jobs.map(({ src, dst_dir, name }) => ({ src, dst_dir, name })), verify: !!cfg.card.verify, workers: 2 });
      const mark = loadImported();
      const now = Date.now();
      for (const r of results) if (r.status !== "error" && fileBySrc.has(r.src)) mark[T.importKey(fileBySrc.get(r.src))] = now;
      saveImported(mark);
      if (backup) {
        const bjobs = T.rebaseJobs(jobs, root, backup, SEP);
        backupResults = await runTask("card", cardUI, `Đang chép bản sao lưu ${bjobs.length} file…`, "media_copy",
          { jobs: bjobs.map(({ src, dst_dir, name }) => ({ src, dst_dir, name })), verify: !!cfg.card.verify, workers: 2 });
      }
    } catch (e) {
      return say("Chép không thành công: " + (e.message || e), "Chép ảnh từ thẻ nhớ");
    }

    // 5) Kết quả.
    const c = countBy(results);
    const bc = backup ? countBy(backupResults) : null;
    const clean = c.error === 0 && c.cancelled === 0 && (!bc || (bc.error === 0 && bc.cancelled === 0));
    const firstDir = mode === "default" ? T.joinPath(SEP, root, ...T.dateFolder(chosen[0].date)) : root;
    let html = `<div class="${clean ? "ok" : "warn"}">${clean ? "✓ Chép xong" : "Đã chép, nhưng có file chưa xong"}: ${c.copied} file mới${c.existed ? `, ${c.existed} file đã có sẵn (bỏ qua)` : ""}${c.cancelled ? `, ${c.cancelled} file bị dừng` : ""}.</div>`;
    if (bc) html += `<div>Bản sao lưu: ${bc.copied} file mới${bc.existed ? `, ${bc.existed} đã có` : ""}${bc.error ? `, <span class="err">${bc.error} lỗi</span>` : ""}.</div>`;
    if (clean && cfg.card.verify) html += `<div class="muted">Đã đọc lại và so từng file với thẻ — có thể format thẻ.</div>`;
    else if (!clean) html += `<div class="warn">Chưa nên format thẻ — cắm lại thẻ để chép nốt các file còn thiếu.</div>`;
    html += errorList(results) + (backup ? errorList(backupResults) : "");
    showResult("cardResult", html, firstDir);
    log(`Chép thẻ ${label}: ${c.copied} file mới, ${c.existed} đã có, ${c.error} lỗi → ${firstDir}`, clean ? "" : "warn");

    // 6) Gợi ý chép vào thư mục hợp đồng chụp cùng ngày.
    if (cfg.card.suggest && cfg.token) {
      const done = results.filter((r) => r.status !== "error" && r.dest);
      await suggestContract(chosen, done, fileBySrc);
    }
  }

  async function suggestContract(groups, done, fileBySrc) {
    let list;
    try { list = await contractsList(); } catch { return; }
    const dates = groups.map((g) => g.date);
    const matches = T.contractsOnDates(list, dates).slice(0, 3);
    if (!matches.length) return;
    const idx = await choose(
      `Có hợp đồng chụp ${dates.length === 1 ? `ngày ${T.viDate(dates[0])}` : "trong các ngày vừa chép"}:\n${matches.map((c) => "• " + contractLabel(c)).join("\n")}\n\nChép thêm ảnh vừa chép vào thư mục hợp đồng? (JPG → JPG Goc, RAW → Raw, video → Video Goc)`,
      matches.map((c) => `Chép vào ${c.code || c.client_name || "hợp đồng"}`), "Gợi ý hợp đồng", "Không");
    if (idx < 0) return;
    const c = matches[idx];
    const day = String(c.event_date).slice(0, 10);
    let f;
    try { f = await contractFolders(c); } catch (e) { return say("Chưa chép vào hợp đồng được: " + (e.message || e), "Gợi ý hợp đồng"); }
    // Chỉ ảnh của đúng ngày hợp đồng (thẻ có nhiều ngày thì không lẫn).
    const jobs = [];
    for (const r of done) {
      const file = fileBySrc.get(r.src);
      if (!file || T.shotDate(file) !== day) continue;
      const dst = file.kind === "video" ? f.video : file.kind === "raw" || file.kind === "sidecar" ? f.raw : f.photo;
      if (dst) jobs.push({ src: r.dest, dst_dir: dst, name: T.baseName(r.dest) });
    }
    if (!jobs.length) return say("Không có file nào hợp với thư mục của hợp đồng này.", "Gợi ý hợp đồng");
    await allow(f.base);
    try {
      const res = await runTask("card", cardUI, `Đang chép ${jobs.length} file vào hợp đồng ${c.code || ""}…`, "media_copy", { jobs, verify: false, workers: 3 });
      const k = countBy(res);
      log(`Chép vào hợp đồng ${contractLabel(c)}: ${k.copied} file mới, ${k.existed} đã có, ${k.error} lỗi.`, k.error ? "warn" : "");
      showResult("cardResult", $("cardResult").innerHTML + `<div class="ok" style="margin-top:8px">✓ Đã chép ${k.copied} file vào hợp đồng ${esc(contractLabel(c))}.</div>${errorList(res)}`, f.base);
    } catch (e) {
      say("Chép vào hợp đồng không thành công: " + (e.message || e), "Gợi ý hợp đồng");
    }
  }

  // ═══ LỌC ẢNH THEO TÊN ══════════════════════════════════════════════════════
  const filterUI = progressUI("filter");
  let filterMode = "album";
  let albumNames = [];
  let filterPlan = null;
  function filterNames() { return filterMode === "album" ? albumNames : T.parseNames($("filterPaste").value); }
  function filterInfo() {
    const n = filterNames().length;
    $("filterNamesInfo").textContent = n ? `${n} tên ảnh.` : filterMode === "album" ? "Chọn album để lấy danh sách ảnh khách chọn." : "Dán tên ảnh, mỗi tên một dòng (hoặc cách nhau bằng dấu phẩy).";
    filterPlan = null; $("filterRun").disabled = true; $("filterSummary").classList.add("hidden");
  }
  document.querySelectorAll("#filterMode button").forEach((b) => {
    b.onclick = () => {
      filterMode = b.dataset.mode;
      document.querySelectorAll("#filterMode button").forEach((x) => x.classList.toggle("active", x === b));
      $("filterAlbumBox").classList.toggle("hidden", filterMode !== "album");
      $("filterPasteBox").classList.toggle("hidden", filterMode !== "paste");
      filterInfo();
    };
  });
  $("filterPaste").oninput = filterInfo;
  async function loadAlbums() {
    const sel = $("filterAlbum");
    if (!cfg.token) return;
    try {
      const r = await apiJson("/api/desktop/albums");
      const cur = sel.value;
      sel.innerHTML = `<option value="">— Chọn album (${r.albums.length}) —</option>` + r.albums.map((a) => `<option value="${esc(a.id)}">${esc(a.title || "Album không tên")}</option>`).join("");
      sel.value = cur;
    } catch (e) {
      $("filterNamesInfo").textContent = "Không tải được danh sách album: " + (e.message || e);
    }
  }
  $("filterAlbumReload").onclick = loadAlbums;
  $("filterAlbum").onchange = async () => {
    const id = $("filterAlbum").value;
    albumNames = [];
    filterInfo();
    if (!id) return;
    $("filterNamesInfo").textContent = "Đang tải danh sách ảnh khách chọn…";
    try {
      const r = await apiJson("/api/desktop/albums?id=" + encodeURIComponent(id));
      albumNames = r.names || [];
      filterInfo();
      if (!albumNames.length) $("filterNamesInfo").textContent = "Khách chưa chọn ảnh nào trong album này.";
    } catch (e) {
      $("filterNamesInfo").textContent = "Không tải được ảnh khách chọn: " + (e.message || e);
    }
  };
  function renderFilterPaths() {
    $("filterSrc").textContent = cfg.tools.filterSrc || "Chưa chọn thư mục";
    $("filterDest").textContent = cfg.tools.filterDest || "Chưa chọn thư mục";
  }
  $("filterPickSrc").onclick = async () => {
    const p = await pickFolder("Chọn thư mục chứa ảnh gốc");
    if (!p) return;
    cfg.tools.filterSrc = p;
    if (!cfg.tools.filterDest) cfg.tools.filterDest = join(p, "Anh khach chon");
    saveCfg(); syncRoots(); renderFilterPaths(); filterInfo();
  };
  $("filterPickDest").onclick = async () => {
    const p = await pickFolder("Chọn thư mục để chép ảnh khách chọn vào");
    if (!p) return;
    cfg.tools.filterDest = p; saveCfg(); syncRoots(); renderFilterPaths(); filterInfo();
  };
  for (const id of ["filterRecursive", "filterKindPhoto", "filterKindRaw", "filterKindVideo", "filterXmp"]) $(id).onchange = filterInfo;

  $("filterScan").onclick = async () => {
    const names = filterNames();
    if (!names.length) return say(filterMode === "album" ? "Chọn album có ảnh khách chọn trước." : "Dán danh sách tên ảnh trước.", "Lọc ảnh theo tên");
    if (!cfg.tools.filterSrc) return say("Chọn thư mục chứa ảnh gốc trước.", "Lọc ảnh theo tên");
    if (!cfg.tools.filterDest) return say("Chọn thư mục để chép vào.", "Lọc ảnh theo tên");
    await syncRoots();
    $("filterScan").disabled = true;
    try {
      const files = (await invoke("media_scan", { path: cfg.tools.filterSrc, recursive: $("filterRecursive").checked, withMeta: false }))
        .filter((f) => !under(f.path, cfg.tools.filterDest)); // không lấy lại ảnh ở thư mục đích
      const m = T.matchNames(files, names, {
        kinds: { photo: $("filterKindPhoto").checked, raw: $("filterKindRaw").checked, video: $("filterKindVideo").checked },
        xmp: $("filterXmp").checked,
      });
      filterPlan = m;
      const bytes = m.picked.reduce((s, f) => s + (f.size || 0), 0);
      let html = `<div class="${m.missing.length ? "warn" : "ok"}">Khớp ${m.matched}/${m.wanted} tên · ${m.picked.length} file sẽ chép (${fmtBytes(bytes)}).</div>`;
      if (m.missing.length) html += `<div class="warn" style="margin-top:6px">${m.missing.length} tên không tìm thấy file:</div><ul>${m.missing.slice(0, 40).map((n) => `<li>${esc(n)}</li>`).join("")}${m.missing.length > 40 ? `<li>… và ${m.missing.length - 40} tên khác</li>` : ""}</ul>`;
      showResult("filterSummary", html);
      $("filterRun").disabled = !m.picked.length;
    } catch (e) {
      say("Không đọc được thư mục: " + (e.message || e), "Lọc ảnh theo tên");
    } finally {
      $("filterScan").disabled = false;
    }
  };
  $("filterRun").onclick = async () => {
    if (!filterPlan || !filterPlan.picked.length) return;
    if (running) return say("Đang có một đợt chép/xuất khác chạy — chờ xong rồi thử lại.", "Lọc ảnh theo tên");
    const dest = cfg.tools.filterDest;
    const jobs = filterPlan.picked.map((f) => ({ src: f.path, dst_dir: dest, name: f.name }));
    $("filterRun").disabled = true;
    try {
      const res = await runTask("filter", filterUI, `Đang chép ${jobs.length} file…`, "media_copy", { jobs, verify: true, workers: 4 });
      const k = countBy(res);
      showResult("filterSummary", `<div class="${k.error ? "warn" : "ok"}">✓ Đã chép ${k.copied} file${k.existed ? `, ${k.existed} file đã có sẵn` : ""}${k.cancelled ? `, ${k.cancelled} bị dừng` : ""}.</div>${filterPlan.missing.length ? `<div class="warn">${filterPlan.missing.length} tên không tìm thấy file (xem lại tên trong danh sách).</div>` : ""}${errorList(res)}`, dest);
      log(`Lọc ảnh theo tên: chép ${k.copied} file vào ${dest}.`);
    } catch (e) {
      say("Chép không thành công: " + (e.message || e), "Lọc ảnh theo tên");
    } finally {
      filterPlan = null;
    }
  };

  // ═══ KHÁCH CHỌN XONG → BÁO + GOM ẢNH CHO THỢ CHỈNH ═══════════════════════════
  // cfg.pickDests: các thư mục studio đã chọn để chép ảnh khách chọn (không quét lại).
  // cfg.picks: albumId → { seen: doneAt đã báo, gathered: lúc gom, dest, count, src? }
  cfg.picks = cfg.picks || {};
  cfg.picksNotify = cfg.picksNotify !== false;
  let picksList = [];
  const picksRoots = () => Object.values(cfg.picks).flatMap((p) => [p.src, p.dest]).filter(Boolean);
  const prevToolRoots = window.toolRoots;
  window.toolRoots = () => [...prevToolRoots(), ...picksRoots()];

  /** Thư mục trên máy chứa ảnh gốc của album (thư mục đầu = nơi tạo “Khach Chon”). */
  async function pickSources(a) {
    const out = [];
    if (a.contractId) {
      const c = (await contractsList()).find((x) => x.id === a.contractId);
      if (c && cfg.mediaDir) { try { out.push((await contractFolders(c)).base); } catch { /* chưa có cây thư mục */ } }
      const custom = cfg.local && cfg.local.custom && cfg.local.custom[a.contractId];
      if (custom && custom.selection) out.push(custom.selection);
    }
    for (const f of Object.values((cfg.local && cfg.local.folders) || {})) if (f && f.albumId === a.id) out.push(f.path);
    if (cfg.picks[a.id] && cfg.picks[a.id].src) out.push(cfg.picks[a.id].src);
    return T.outerRoots(out);
  }

  /** Số file có sẵn trong thư mục (thư mục chưa có → 0). */
  const countFiles = async (path) => {
    try { return (await invoke("media_scan", { path, recursive: true, withMeta: false })).length; } catch { return 0; }
  };

  /** Hỏi: ảnh gốc ở đâu, chép vào đâu, loại file nào. Trả null = thôi. */
  async function askGather(a, srcs, rec) {
    const st = { srcs, dest: rec.dest || join(srcs[0], T.PICK_DIR), auto: !rec.dest };
    const body = document.createElement("div");
    body.innerHTML = `<p class="muted">Chép đúng những ảnh khách đã chọn sang một thư mục khác. Ảnh gốc giữ nguyên.</p>
      <div class="folder-pick"><div><b>Ảnh gốc</b><div class="muted" data-t="src"></div></div><button type="button" class="btn small" data-t="pickSrc">Chọn…</button></div>
      <div class="folder-pick"><div><b>Chép vào thư mục</b><div class="muted" data-t="dest"></div></div><button type="button" class="btn small" data-t="pickDest">Chọn…</button></div>
      <label>Loại file cần chép</label>
      <div class="seg" data-t="kinds"><button data-v="both">Cả JPG và RAW</button><button data-v="jpg">Chỉ JPG</button><button data-v="raw">Chỉ RAW</button></div>
      <p class="hint">App tìm file theo tên ảnh khách chọn: khách chọn trên ảnh JPG vẫn chép được file RAW cùng tên. File .xmp đi kèm RAW.</p>`;
    const el = (t) => body.querySelector(`[data-t="${t}"]`);
    const paint = () => { el("src").textContent = st.srcs.join(" · "); el("dest").textContent = st.dest; };
    paint();
    const kinds = segButtons(el("kinds"), "both");
    el("pickSrc").onclick = async () => {
      const p = await pickFolder(`Chọn thư mục ảnh gốc của “${a.title || "album"}”`);
      if (!p) return;
      st.srcs = [p]; rec.src = p;
      if (st.auto) st.dest = join(p, T.PICK_DIR);
      paint();
    };
    el("pickDest").onclick = async () => {
      const p = await pickFolder("Chọn thư mục để chép ảnh khách chọn vào");
      if (p) { st.dest = p; st.auto = false; paint(); }
    };
    for (;;) {
      if (!(await formModal(`Chép ảnh khách chọn · ${a.title || "album"}`, body, "Chép ảnh"))) return null;
      await allow(...st.srcs, st.dest);
      const bad = T.pickDestProblem(st.dest, st.srcs, { used: cfg.pickDests || [], fileCount: await countFiles(st.dest) });
      if (!bad) return { srcs: st.srcs, dest: st.dest, kinds: kinds() };
      await say(bad === "same"
        ? "Thư mục chép vào đang trùng thư mục ảnh gốc — chọn một thư mục khác."
        : "Thư mục này nằm trong thư mục ảnh gốc và đang có ảnh sẵn, dễ lẫn với ảnh gốc. Chọn (hoặc tạo) một thư mục trống.", "Chép ảnh khách chọn");
    }
  }

  async function gatherPicks(a, askFolder) {
    if (running) return say("Đang có một đợt chép/xuất khác chạy — chờ xong rồi thử lại.", "Chép ảnh khách chọn");
    let names;
    try { names = (await apiJson("/api/desktop/albums?id=" + encodeURIComponent(a.id))).names || []; }
    catch (e) { return say("Không tải được danh sách ảnh khách chọn: " + (e.message || e), "Chép ảnh khách chọn"); }
    if (!names.length) return say("Khách chưa chọn ảnh nào trong album này.", "Chép ảnh khách chọn");
    const rec = (cfg.picks[a.id] = cfg.picks[a.id] || {});
    let srcs = askFolder ? [] : await pickSources(a);
    if (!srcs.length) {
      const p = await pickFolder(`Chọn thư mục ảnh gốc của “${a.title || "album"}”`);
      if (!p) return;
      rec.src = p; srcs = [p];
    }
    const opt = await askGather(a, srcs, rec);
    if (!opt) return;
    srcs = T.outerRoots(opt.srcs);
    const dest = opt.dest;
    // Nhớ chỗ chép: thư mục này nằm trong thư mục ảnh gốc thì không đăng lên album, không chép lại lần nữa.
    cfg.pickDests = [dest, ...(cfg.pickDests || []).filter((d) => d !== dest)].slice(0, 300);
    saveCfg();
    go("filter");
    $("filterSummary").classList.add("hidden");
    const seen = new Set();
    const files = [];
    try {
      for (const s of srcs) for (const f of await invoke("media_scan", { path: s, recursive: true, withMeta: false })) {
        if (!seen.has(f.path) && !T.isPickCopy(f.path, s, cfg.pickDests)) { seen.add(f.path); files.push(f); }
      }
    } catch (e) { return say("Không đọc được thư mục ảnh: " + (e.message || e), "Chép ảnh khách chọn"); }
    const m = T.pickPlan(files, names, opt.kinds);
    const kindVi = { both: "JPG + RAW", jpg: "chỉ JPG", raw: "chỉ RAW" }[opt.kinds];
    if (!m.picked.length) {
      return say(m.lacking.length
        ? `Tìm thấy ảnh khách chọn nhưng không có file loại bạn cần (${kindVi}) trong:\n${srcs.join("\n")}`
        : `Không tìm thấy file nào khớp ${names.length} tên ảnh khách chọn trong:\n${srcs.join("\n")}\n\nChọn lại “Ảnh gốc” nếu ảnh nằm chỗ khác.`, "Chép ảnh khách chọn");
    }
    const jobs = m.picked.map((f) => ({ src: f.path, dst_dir: dest, name: f.name }));
    try {
      const res = await runTask("filter", filterUI, `Chép ${m.matched} ảnh khách chọn của “${a.title || "album"}”…`, "media_copy", { jobs, verify: true, workers: 4 });
      const k = countBy(res);
      const lost = m.missing.length + m.lacking.length;
      Object.assign(rec, { gathered: Date.now(), dest, count: m.matched, missing: lost });
      saveCfg(); renderPicks();
      const listOf = (title, arr) => arr.length ? `<div class="warn" style="margin-top:6px">${arr.length} ${title}:</div><ul>${arr.slice(0, 40).map((n) => `<li>${esc(n)}</li>`).join("")}${arr.length > 40 ? `<li>… và ${arr.length - 40} tên khác</li>` : ""}</ul>` : "";
      showResult("filterSummary", `<div class="${k.error || lost || k.cancelled ? "warn" : "ok"}">✓ “${esc(a.title || "album")}” (${kindVi}): ${m.matched}/${m.wanted} ảnh khách chọn — ${m.photos} JPG, ${m.raws} RAW · ${k.copied} file mới chép${k.existed ? `, ${k.existed} file đã có` : ""}${k.cancelled ? `, ${k.cancelled} bị dừng` : ""} vào ${esc(dest)}.</div>${listOf("tên không tìm thấy file", m.missing)}${listOf(`ảnh không có file ${opt.kinds === "raw" ? "RAW" : "JPG"}`, m.lacking)}${errorList(res)}`, dest);
      log(`Chép ảnh khách chọn “${a.title || a.id}” (${kindVi}): ${m.matched}/${m.wanted} ảnh → ${dest}.`);
    } catch (e) {
      say("Chép không thành công: " + (e.message || e), "Chép ảnh khách chọn");
    }
  }

  function renderPicks() {
    const box = $("picksList");
    const card = $("picksCard");
    $("picksNotify").checked = cfg.picksNotify;
    card.classList.toggle("hidden", !picksList.length);
    const waiting = picksList.filter((a) => !(cfg.picks[a.id] && cfg.picks[a.id].gathered >= Date.parse(a.doneAt)));
    const badge = $("picksBadge");
    badge.textContent = waiting.length ? String(waiting.length) : "";
    badge.classList.toggle("hidden", !waiting.length);
    box.innerHTML = picksList.slice(0, 30).map((a, i) => {
      const r = cfg.picks[a.id] || {};
      const done = r.gathered >= Date.parse(a.doneAt);
      const d = new Date(a.doneAt), z = (n) => String(n).padStart(2, "0");
      const when = `${z(d.getHours())}:${z(d.getMinutes())} ngày ${z(d.getDate())}/${z(d.getMonth() + 1)}`;
      return `<div class="pick-row${done ? "" : " new"}"><div class="pick-main"><div class="pick-title">${esc(a.title || "Album không tên")}</div>
        <div class="muted">Chọn xong lúc ${esc(when)}${done ? ` · đã chép ${r.count} ảnh${r.missing ? ` (thiếu ${r.missing})` : ""}` : ""}</div></div>
        ${done && r.dest ? `<button class="btn small" data-pick-open="${i}">Mở thư mục</button>` : ""}
        <button class="btn small" data-pick-other="${i}" title="Ảnh nằm ở thư mục khác">Thư mục khác…</button>
        <button class="btn small ${done ? "" : "primary"}" data-pick-go="${i}">${done ? "Chép lại…" : "Chép ảnh…"}</button></div>`;
    }).join("");
    box.querySelectorAll("[data-pick-go]").forEach((b) => { b.onclick = () => gatherPicks(picksList[+b.dataset.pickGo], false); });
    box.querySelectorAll("[data-pick-other]").forEach((b) => { b.onclick = () => gatherPicks(picksList[+b.dataset.pickOther], true); });
    box.querySelectorAll("[data-pick-open]").forEach((b) => {
      b.onclick = () => invoke("open_folder", { path: cfg.picks[picksList[+b.dataset.pickOpen].id].dest }).catch(() => say("Không mở được thư mục."));
    });
  }
  $("picksNotify").onchange = () => { cfg.picksNotify = $("picksNotify").checked; saveCfg(); };

  /** Hỏi máy chủ album khách vừa “Chọn xong” — mỗi 3 phút + khi mở trang Lọc ảnh. */
  async function checkPicks() {
    if (!cfg.token) return;
    let r;
    try { r = await apiJson("/api/desktop/albums?done=1"); } catch { return; }
    picksList = Array.isArray(r.albums) ? r.albums : [];
    const first = !cfg.picksInit;
    const fresh = T.picksFresh(picksList, Object.fromEntries(Object.entries(cfg.picks).map(([k, v]) => [k, v.seen])), first);
    for (const a of picksList) (cfg.picks[a.id] = cfg.picks[a.id] || {}).seen = a.doneAt;
    // Bỏ bản ghi album đã quá hạn (không còn trong danh sách 30 ngày).
    const live = new Set(picksList.map((a) => a.id));
    for (const k of Object.keys(cfg.picks)) if (!live.has(k) && Date.now() - (cfg.picks[k].gathered || 0) > 30 * 86_400_000) delete cfg.picks[k];
    cfg.picksInit = true;
    saveCfg();
    renderPicks();
    if (!fresh.length) return;
    for (const a of fresh) log(`Khách đã chọn xong ảnh: “${a.title || "album"}” — vào Lọc ảnh theo tên để chép ảnh cho thợ chỉnh.`);
    if (cfg.picksNotify) {
      try { window.__TAURI__?.window?.getCurrentWindow?.().requestUserAttention?.(2); } catch { /* không hỗ trợ */ }
      const names = fresh.slice(0, 5).map((a) => `• ${a.title || "Album không tên"}`).join("\n") + (fresh.length > 5 ? `\n… và ${fresh.length - 5} album khác` : "");
      if (await dialog(`Khách đã chọn xong ảnh:\n${names}\n\nChép ảnh khách chọn sang thư mục riêng cho thợ chỉnh? Bạn chọn thư mục và loại file (JPG / RAW) ở bước sau.`, { title: "Khách chọn xong", ok: fresh.length === 1 ? "Chép ảnh…" : "Xem danh sách", cancel: "Để sau" })) {
        if (fresh.length === 1) gatherPicks(fresh[0], false); else go("filter");
      }
    }
  }
  setTimeout(checkPicks, 8000);
  setInterval(checkPicks, 3 * 60_000);

  // ═══ XUẤT JPG TỪ RAW ═══════════════════════════════════════════════════════
  const rawUI = progressUI("raw");
  let rawFiles = [];
  let rawDestMode = "custom";
  function renderRawPaths() {
    $("rawSrc").textContent = cfg.tools.rawSrc || "Chưa chọn thư mục";
    $("rawDest").textContent = cfg.tools.rawDest || "Chưa chọn thư mục";
  }
  async function scanRaw() {
    rawFiles = [];
    $("rawExts").innerHTML = "";
    $("rawResult").classList.add("hidden");
    if (!cfg.tools.rawSrc) return;
    await syncRoots();
    $("rawExts").innerHTML = `<span class="hint">Đang tìm file RAW…</span>`;
    try {
      rawFiles = await invoke("media_scan", { path: cfg.tools.rawSrc, recursive: $("rawRecursive").checked, withMeta: false });
    } catch (e) {
      $("rawExts").innerHTML = `<span class="hint err">Không đọc được thư mục: ${esc(e.message || e)}</span>`;
      return;
    }
    const counts = T.rawExtCounts(rawFiles);
    const exts = Object.keys(counts).sort();
    $("rawExts").innerHTML = exts.length
      ? exts.map((e) => `<label class="check"><input type="checkbox" data-ext="${esc(e)}" checked /> ${esc(e.toUpperCase())} <span class="hint">(${counts[e]})</span></label>`).join("")
      : `<span class="hint">Không có file RAW nào trong thư mục này.</span>`;
  }
  $("rawPickSrc").onclick = async () => {
    const p = await pickFolder("Chọn thư mục chứa file RAW");
    if (!p) return;
    cfg.tools.rawSrc = p;
    if (!cfg.tools.rawDest) cfg.tools.rawDest = join(p, "JPG");
    saveCfg(); renderRawPaths(); scanRaw();
  };
  $("rawPickDest").onclick = async () => {
    const p = await pickFolder("Chọn thư mục để lưu JPG");
    if (!p) return;
    cfg.tools.rawDest = p; saveCfg(); syncRoots(); renderRawPaths();
  };
  $("rawRecursive").onchange = scanRaw;
  document.querySelectorAll("#rawDestMode button").forEach((b) => {
    b.onclick = () => {
      rawDestMode = b.dataset.mode;
      document.querySelectorAll("#rawDestMode button").forEach((x) => x.classList.toggle("active", x === b));
      $("rawDestCustom").classList.toggle("hidden", rawDestMode !== "custom");
      $("rawDestContract").classList.toggle("hidden", rawDestMode !== "contract");
      if (rawDestMode === "contract") fillContracts();
    };
  });
  async function fillContracts() {
    const sel = $("rawContract");
    const list = (await contractsList().catch(() => [])).slice()
      .sort((a, b) => String(b.event_date || "").localeCompare(String(a.event_date || "")));
    const cur = sel.value;
    sel.innerHTML = `<option value="">— Chọn hợp đồng (${list.length}) —</option>` + list.map((c) => `<option value="${esc(c.id)}">${esc(contractLabel(c))}</option>`).join("");
    sel.value = cur;
  }
  $("rawRun").onclick = async () => {
    if (running) return say("Đang có một đợt chép/xuất khác chạy — chờ xong rồi thử lại.", "Xuất JPG từ RAW");
    if (!cfg.tools.rawSrc) return say("Chọn thư mục chứa file RAW trước.", "Xuất JPG từ RAW");
    if (!rawFiles.length) await scanRaw();
    const exts = [...document.querySelectorAll("#rawExts input[data-ext]")].filter((i) => i.checked).map((i) => i.dataset.ext);
    if (!exts.length) return say("Không có loại RAW nào được chọn.", "Xuất JPG từ RAW");
    let dest = cfg.tools.rawDest;
    let keepTree = true;
    let label = dest;
    if (rawDestMode === "contract") {
      const c = _driveList.list.find((x) => x.id === $("rawContract").value);
      if (!c) return say("Chọn hợp đồng để xuất vào thư mục JPG Goc.", "Xuất JPG từ RAW");
      try {
        const f = await contractFolders(c);
        if (!f.photo) throw new Error("Hợp đồng chưa có thư mục ảnh chọn (JPG Goc).");
        dest = f.photo; keepTree = false; label = `JPG Goc của ${contractLabel(c)}`;
      } catch (e) { return say(e.message || String(e), "Xuất JPG từ RAW"); }
    }
    if (!dest) return say("Chọn thư mục để lưu JPG.", "Xuất JPG từ RAW");
    const { jobs, skipped } = T.rawJobs(rawFiles, { sep: SEP, dest, exts, skipWithJpeg: $("rawSkipJpeg").checked, keepTree });
    if (!jobs.length) return say(skipped ? `Cả ${skipped} file RAW đã có JPG cùng tên — không có gì để xuất.` : "Không có file RAW nào để xuất.", "Xuất JPG từ RAW");
    await allow(dest);
    try {
      const res = await runTask("raw", rawUI, `Đang xuất ${jobs.length} ảnh JPG…`, "raw_to_jpeg", { jobs, workers: 3 });
      const k = countBy(res);
      const small = res.filter((r) => r.status === "copied" && Math.max(r.width, r.height) < 2000);
      let html = `<div class="${k.error ? "warn" : "ok"}">✓ Đã xuất ${k.copied} ảnh JPG vào ${esc(label)}${k.existed ? ` · ${k.existed} ảnh đã có JPG ở thư mục đích (giữ nguyên)` : ""}${skipped ? ` · bỏ qua ${skipped} RAW đã có JPG` : ""}${k.cancelled ? ` · ${k.cancelled} bị dừng` : ""}.</div>`;
      if (small.length) html += `<div class="warn" style="margin-top:6px">${small.length} ảnh chỉ có JPG nhúng nhỏ (dưới 2000px, máy ảnh ghi như vậy) — cần file to hơn thì xuất từ Lightroom:</div><ul>${small.slice(0, 15).map((r) => `<li>${esc(T.baseName(r.src))} — ${r.width}×${r.height}</li>`).join("")}${small.length > 15 ? `<li>… và ${small.length - 15} ảnh khác</li>` : ""}</ul>`;
      showResult("rawResult", html + errorList(res), dest);
      log(`Xuất JPG từ RAW: ${k.copied} ảnh → ${dest}${small.length ? ` (${small.length} ảnh nhúng nhỏ)` : ""}.`);
    } catch (e) {
      say("Xuất không thành công: " + (e.message || e), "Xuất JPG từ RAW");
    }
  };

  // ─── Khởi động ─────────────────────────────────────────────────────────────
  renderCardSettings();
  renderFilterPaths();
  renderRawPaths();
  filterInfo();
  syncRoots();
})();
