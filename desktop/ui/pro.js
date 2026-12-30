/* MStudo Desktop — TỐI ƯU ADOBE + ALBUM TỪ MÁY STUDIO.
 *
 * Nạp SAU tools.js (dùng window.toolsShared) và pro-core.js (phần tính toán).
 *   - Tối ưu Adobe: kiểm tra máy, gợi ý cho Lightroom Classic / Photoshop /
 *     Camera Raw, vài thao tác Windows có sao lưu + khôi phục, tự tắt app nền
 *     của Adobe khi Lightroom mở.
 *   - Album từ máy studio: đặt máy chính (Cloudflare Tunnel), cài đặt đồng bộ
 *     Drive / link mặc định / tên thư mục, đăng ảnh từng hợp đồng, tự đăng lại
 *     khi thư mục đổi.
 */
(() => {
  const P = window.ProCore;
  const S = window.toolsShared;
  const esc = S.esc;
  const post = async (path, body) => {
    const r = await httpPost(cfg.server + path, cfg.token, JSON.stringify(body || {}));
    let j = {};
    try { j = JSON.parse(b64ToText(r.body_b64)); } catch { /* không phải JSON */ }
    return { status: r.status, j };
  };
  const get = async (path) => {
    const r = await httpGet(cfg.server + path, cfg.token);
    let j = {};
    try { j = JSON.parse(b64ToText(r.body_b64)); } catch { /* không phải JSON */ }
    return { status: r.status, j };
  };

  cfg.adobe = Object.assign({ watch: false, delay: 90, names: null, priority: false, backup: {} }, cfg.adobe || {});
  cfg.local = Object.assign({ secret: "", hostname: "", tunnel: "", published: {}, custom: {}, folders: {} }, cfg.local || {});
  cfg.local.custom = cfg.local.custom || {};
  cfg.local.folders = cfg.local.folders || {};
  saveCfg();
  // Thư mục studio tự chọn (từng hợp đồng / album từ thư mục) cũng phải nằm
  // trong danh sách thư mục Rust được phép đọc (app.js → set_roots).
  window.localRoots = () => [
    ...Object.values(cfg.local.custom || {}).flatMap((x) => [x && x.selection, x && x.delivery]),
    ...Object.values(cfg.local.folders || {}).map((f) => f && f.path),
  ].filter(Boolean);

  window.onPageEnter = (page, first) => {
    if (page === "adobe" && first) renderAdobeSettings();
    if (page === "local") localEnter();
  };

  // ═══ TỐI ƯU ADOBE ══════════════════════════════════════════════════════════
  let adobeInfo = null;
  const isWin = () => !IS_MAC;
  const ACTION_LABEL = { gpu_pref_set: "Đặt card rời", power_high: "Bật Hiệu suất cao", services_manual: "Chuyển sang chạy khi cần", kill_bg: "Tắt ngay", watch_on: "Bật tự tắt", open_lightroom: "Mở Lightroom" };
  const APP_NAME = { lightroom: "Lightroom", photoshop: "Photoshop" };
  const ACTION_ERR = {
    no_high_perf: "Máy này không có chế độ Hiệu suất cao (máy tiết kiệm điện hiện đại). Có thể chỉnh trong Settings › Power.",
    admin_cancelled: "Đã huỷ hộp thoại quyền quản trị — chưa đổi gì.",
    no_adobe_apps: "Không tìm thấy Lightroom / Photoshop trong C:\\Program Files\\Adobe.",
    app_not_found: "Không tìm thấy app Adobe này trên máy (cài ở thư mục khác?). Mở bằng tay giúp nhé.",
    unsupported: "Máy này không hỗ trợ thao tác này.",
  };

  function bgDefaults(info) {
    return (info?.bg_procs || []).filter((p) => p.group === "safe").map((p) => p.name);
  }
  function renderProcs() {
    const box = $("adobeProcs");
    const list = adobeInfo?.bg_procs || [];
    if (!list.length) { box.innerHTML = `<span class="muted">Bấm “Kiểm tra máy” để thấy danh sách app nền.</span>`; return; }
    const chosen = new Set(cfg.adobe.names || bgDefaults(adobeInfo));
    box.innerHTML = list.map((p) => `<label class="check"><input type="checkbox" data-proc="${esc(p.name)}" ${chosen.has(p.name) ? "checked" : ""}/> ${esc(p.name)}${p.group === "more" ? ' <span class="hint">(thêm)</span>' : ""}</label>`).join("");
    box.querySelectorAll("[data-proc]").forEach((cb) => {
      cb.onchange = () => {
        cfg.adobe.names = [...box.querySelectorAll("[data-proc]:checked")].map((x) => x.dataset.proc);
        saveCfg(); applyWatch();
      };
    });
  }
  function applyWatch() {
    const names = cfg.adobe.names || bgDefaults(adobeInfo);
    invoke("adobe_watch", { enabled: !!cfg.adobe.watch && names.length > 0, delay: +cfg.adobe.delay || 90, names, priority: !!cfg.adobe.priority && isWin() }).catch(() => {});
  }
  function renderAdobeSettings() {
    $("adobeWatch").checked = !!cfg.adobe.watch;
    $("adobeDelay").value = cfg.adobe.delay || 90;
    $("adobePrio").checked = !!cfg.adobe.priority;
    $("adobePrioRow").classList.toggle("hidden", !isWin());
    renderProcs();
    renderChanges();
  }
  $("adobeWatch").onchange = () => { cfg.adobe.watch = $("adobeWatch").checked; saveCfg(); applyWatch(); if (cfg.adobe.watch && !adobeInfo) scanAdobe(); };
  $("adobeDelay").onchange = () => { cfg.adobe.delay = Math.min(900, Math.max(15, +$("adobeDelay").value || 90)); $("adobeDelay").value = cfg.adobe.delay; saveCfg(); applyWatch(); };
  $("adobePrio").onchange = () => { cfg.adobe.priority = $("adobePrio").checked; saveCfg(); applyWatch(); };
  $("adobeKillNow").onclick = () => runAction("kill_bg");

  if (window.__TAURI__?.event) {
    window.__TAURI__.event.listen("adobe-event", (ev) => {
      const p = ev.payload || {};
      if (p.kind === "lightroom") log(`Lightroom đang mở: đã tắt ${p.killed?.length ? p.killed.join(", ") : "0 app nền"}${p.priority ? ", ưu tiên CPU Cao" : ""}.`);
    }).catch(() => {});
  }

  function infoTable(i) {
    const disks = (i.disks || []).map((d) => {
      const s = P.isSsd(d);
      return `${esc(d.mount)} ${s === true ? "SSD" : s === false ? "HDD" : "?"} · trống ${d.free_gb ?? "?"}/${d.total_gb ?? "?"} GB`;
    }).join("<br>");
    const rows = [
      ["Hệ điều hành", esc(i.os || "")],
      ["CPU", `${esc(i.cpu || "?")}${i.cores ? ` · ${i.cores} nhân / ${i.threads} luồng` : ""}`],
      ["RAM", i.ram_gb ? `${i.ram_gb} GB` : "?"],
      ["Card đồ hoạ", (i.gpus || []).map((g) => `${esc(g.name)}${g.vram_mb ? ` · ${Math.round(g.vram_mb / 102.4) / 10} GB` : ""}`).join("<br>") || "?"],
      ["Màn hình", (i.screens || []).map((s) => `${s.w}×${s.h}`).join(", ") || "?"],
      ["Ổ đĩa", disks || "?"],
      ["Adobe", (i.apps || []).map((a) => esc(a.name)).join(", ") || "Không thấy Lightroom / Photoshop"],
      ["Catalog", i.catalog?.path ? `${esc(i.catalog.path)}${i.catalog.size_mb ? ` · ${i.catalog.size_mb} MB` : ""}` : "—"],
    ];
    return `<table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>`;
  }

  async function scanAdobe() {
    $("adobeScan").disabled = true;
    $("adobeInfo").textContent = "Đang kiểm tra…";
    try {
      adobeInfo = await invoke("adobe_info");
      $("adobeInfo").innerHTML = infoTable(adobeInfo || {});
      renderRecs();
      renderProcs();
      applyWatch();
    } catch (e) {
      $("adobeInfo").textContent = "Không đọc được thông tin máy: " + (e?.message || e);
    } finally {
      $("adobeScan").disabled = false;
    }
  }
  $("adobeScan").onclick = scanAdobe;

  function renderRecs() {
    const recs = P.recommend(adobeInfo, { watch: !!cfg.adobe.watch });
    const box = $("adobeRecs");
    if (!recs.length) { box.innerHTML = `<p class="muted">Không có gợi ý.</p>`; return; }
    const icon = { warn: "⚠", tip: "•", ok: "✓" };
    const btns = (r, i) => {
      const main = r.level === "warn" ? " primary" : "";
      const out = [];
      if (r.action) out.push(`<button class="btn small${main}" data-rec="${i}">${ACTION_LABEL[r.action] || "Làm"}</button>`);
      if (r.guide) out.push(`<button class="btn small${r.action ? "" : main}" data-guide="${i}">${r.guide.app ? `Làm trong ${APP_NAME[r.guide.app]}` : "Hướng dẫn"}</button>`);
      if (r.folder) out.push(`<button class="btn small" data-folder="${i}">Mở thư mục</button>`);
      return out.length ? `<div class="rec-actions">${out.join("")}</div>` : "";
    };
    box.innerHTML = recs.map((r, i) => `<div class="item rec-${r.level}"><div><div class="item-title">${icon[r.level]} ${esc(r.title)} <span class="hint">${esc(r.area)}</span></div><div class="muted">${esc(r.detail)}</div></div>${btns(r, i)}</div>`).join("");
    box.querySelectorAll("[data-rec]").forEach((b) => { b.onclick = () => runAction(recs[+b.dataset.rec].action); });
    box.querySelectorAll("[data-guide]").forEach((b) => { b.onclick = () => showGuide(recs[+b.dataset.guide]); });
    box.querySelectorAll("[data-folder]").forEach((b) => {
      b.onclick = () => invoke("open_folder", { path: recs[+b.dataset.folder].folder }).catch((e) => say("Không mở được thư mục: " + (e?.message || e)));
    });
  }

  /** Cài đặt nằm trong Lightroom/Photoshop (Adobe không cho chỉnh từ ngoài): các bước + mở app. */
  async function showGuide(r) {
    const g = r.guide;
    const text = g.steps.map((x, i) => `${i + 1}. ${x}`).join("\n");
    const app = g.app;
    const go = await dialog(text, { title: r.title, ok: app ? `Mở ${APP_NAME[app]}` : "Đã hiểu", cancel: app ? "Đóng" : "" });
    if (go && app) openAdobe(app);
  }
  async function openAdobe(app) {
    try {
      await invoke("adobe_apply", { action: "open_app", arg: app });
      log(`Đã mở ${APP_NAME[app]}.`);
    } catch (e) {
      const m = String(e?.message || e);
      say(ACTION_ERR[m] || "Không mở được: " + m);
    }
  }

  async function runAction(action) {
    if (action === "watch_on") {
      cfg.adobe.watch = true; saveCfg();
      $("adobeWatch").checked = true; applyWatch(); renderRecs();
      log("Đã bật tự tắt app nền khi mở Lightroom.", "ok");
      return;
    }
    if (action === "open_lightroom") return openAdobe("lightroom");
    let arg = null;
    if (action === "kill_bg") arg = cfg.adobe.names || bgDefaults(adobeInfo);
    if (action === "services_manual") {
      const ok = await dialog("Đổi các dịch vụ cập nhật / kiểm tra bản quyền của Adobe sang “chạy khi cần”. Windows sẽ hỏi quyền quản trị. Có thể khôi phục bất cứ lúc nào.\n\nLưu ý: phần mềm diệt virus đôi khi cảnh báo thao tác này vì app chưa ký số.", { ok: "Tiếp tục", cancel: "Thôi" });
      if (!ok) return;
    }
    try {
      // Lưu trạng thái CŨ trước — khôi phục đúng như lúc đầu, kể cả đổi nhiều lần.
      if (action === "services_manual" && !cfg.adobe.backup.services) {
        cfg.adobe.backup.services = Object.fromEntries((adobeInfo?.services || []).map((s) => [s.name, s.start]));
      }
      const prev = await invoke("adobe_apply", { action, arg });
      if (action === "power_high" && !cfg.adobe.backup.power) cfg.adobe.backup.power = prev;
      if (action === "gpu_pref_set" && !cfg.adobe.backup.gpu) cfg.adobe.backup.gpu = prev;
      saveCfg();
      if (action === "kill_bg") say(Array.isArray(prev) && prev.length ? `Đã tắt: ${prev.join(", ")}.` : "Không có app nền nào đang chạy.");
      else log(`Tối ưu Adobe: ${ACTION_LABEL[action] || action} — xong.`);
      renderChanges();
      await scanAdobe();
    } catch (e) {
      const m = String(e?.message || e);
      say(ACTION_ERR[m] || "Chưa làm được: " + m);
      if (action === "services_manual" && m === "admin_cancelled") { delete cfg.adobe.backup.services; saveCfg(); }
    }
  }

  function renderChanges() {
    const b = cfg.adobe.backup || {};
    const items = [];
    if (b.power) items.push("Chế độ điện → Hiệu suất cao");
    if (b.gpu) items.push("Lightroom/Photoshop → card đồ hoạ rời");
    if (b.services) items.push("Dịch vụ Adobe → chạy khi cần");
    $("adobeChanges").innerHTML = items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "Chưa thay đổi gì.";
    $("adobeRestore").disabled = !items.length;
  }
  $("adobeRestore").onclick = async () => {
    const b = cfg.adobe.backup || {};
    const errs = [];
    for (const [key, action] of [["power", "power_restore"], ["gpu", "gpu_pref_restore"], ["services", "services_restore"]]) {
      if (!b[key]) continue;
      try { await invoke("adobe_apply", { action, arg: b[key] }); delete b[key]; }
      catch (e) { errs.push(`${key}: ${ACTION_ERR[String(e?.message || e)] || e?.message || e}`); }
    }
    saveCfg(); renderChanges();
    say(errs.length ? "Khôi phục chưa hết:\n" + errs.join("\n") : "Đã khôi phục các cài đặt như ban đầu.");
    if (adobeInfo) scanAdobe();
  };

  // Bật lại theo dõi Lightroom khi mở app (không cần vào trang).
  if (cfg.adobe.watch) {
    invoke("adobe_info").then((i) => { adobeInfo = i; applyWatch(); }).catch(() => {});
  }

  // ═══ ALBUM TỪ MÁY STUDIO ═══════════════════════════════════════════════════
  const localUI = S.progressUI("local");
  let localStop = false; // bấm Dừng lúc giữa hai đợt (chưa có lệnh Rust nào chạy)
  $("localCancel").onclick = () => { localStop = true; invoke("media_cancel").catch(() => {}); };
  let localState = null; // GET /api/desktop/local
  let localBusy = false;
  // Vẽ lại nút "Đang đăng / Bỏ chờ" mỗi khi hàng đợi đổi (chưa mở trang album thì thôi).
  const renderPublish = () => { if (localState) { renderLocalContracts(); renderFolders(); } if (localTitle) localTitle(); };
  let localTitle = null; // vẽ lại tiêu đề thanh tiến trình (số album còn chờ)
  const queue = P.publishQueue(() => renderPublish());
  window.publishBusy = () => queue.busy();
  const THUMBS_KEY = "localThumbs";
  // Sổ "ảnh nào đã có ảnh nhỏ" — đọc từ bộ nhớ, ghi xuống IndexedDB mỗi album một
  // dòng. Trước đây nằm trong localStorage (tối đa ~5 triệu ký tự): vài chục nghìn
  // ảnh là đầy, ghi hỏng trong im lặng → mở lại app mất chỗ đang làm dở.
  let thumbMem = {};
  let thumbDb = null;
  const idb = (rq) => new Promise((ok, no) => { rq.onsuccess = () => ok(rq.result); rq.onerror = () => no(rq.error); });
  const thumbPut = (entries) => new Promise((ok, no) => {
    const tx = thumbDb.transaction("t", "readwrite");
    for (const [k, v] of entries) tx.objectStore("t").put(v, k);
    tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error);
  });
  const thumbsReady = (async () => {
    let old = {};
    try { old = JSON.parse(localStorage.getItem(THUMBS_KEY) || "{}") || {}; } catch { /* hỏng */ }
    thumbMem = old;
    try {
      const rq = indexedDB.open("mstudo-thumbs", 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore("t");
      thumbDb = await idb(rq);
      const st = thumbDb.transaction("t").objectStore("t");
      const [keys, vals] = await Promise.all([idb(st.getAllKeys()), idb(st.getAll())]);
      thumbMem = { ...old, ...Object.fromEntries(keys.map((k, i) => [k, vals[i]])) };
      const move = Object.entries(old).filter(([k]) => !keys.includes(k));
      if (move.length) await thumbPut(move);
      localStorage.removeItem(THUMBS_KEY); // chỉ bỏ bản cũ khi bản mới đã ghi xong
    } catch (e) { thumbDb = null; console.warn("sổ ảnh nhỏ", e); }
  })();
  const knownOf = (key) => thumbMem[key] || {};
  async function saveKnown(key, known) {
    thumbMem[key] = known;
    try {
      if (thumbDb) await thumbPut([[key, known]]);
      else localStorage.setItem(THUMBS_KEY, JSON.stringify(thumbMem));
    } catch (e) { console.warn("sổ ảnh nhỏ", e); }
  }
  /**
   * Khớp sổ ảnh nhỏ với file vừa quét (P.matchKnown: nhận ra ảnh cũ khi đổi tên / đổi ổ),
   * bỏ ảnh không còn đăng (máy chủ xoá ảnh nhỏ của nó, ảnh quay lại thì phải tải lại).
   * Không còn ảnh cũ nào → rất có thể chọn nhầm thư mục: bấm tay thì hỏi, tự đăng thì
   * dừng — đăng luôn là mất hết ảnh cũ + lượt chọn của khách.
   */
  async function matchLedger(key, files, scans, { moved, manual }) {
    await thumbsReady;
    const known = knownOf(key);
    const m = P.matchKnown(known, files, scans, moved);
    const n = Object.values(m.lost).reduce((a, b) => a + b, 0);
    if (n) {
      const where = scans.filter((s) => m.lost[s.role]).map((s) => s.abs).join(", ");
      const msg = `Không thấy ảnh nào của album hiện tại trong ${where}.`;
      if (!manual) throw new Error(`${msg} Album giữ nguyên — bấm “Đăng” nếu đúng là muốn thay ảnh.`);
      if (!(await dialog(`${msg}\n\nĐăng tiếp sẽ thay ${n} ảnh cũ và mất lượt chọn của khách trên các ảnh đó.`, { title: "Thay hết ảnh trong album?", ok: "Thay ảnh", cancel: "Giữ album cũ" }))) {
        const e = new Error("album giữ nguyên. Chọn lại đúng thư mục rồi đăng.");
        e.kept = true;
        throw e;
      }
    }
    if (JSON.stringify(m.known) !== JSON.stringify(known)) await saveKnown(key, m.known);
  }

  // Album đang đăng dở: cfg.local.unfinished[key] = { done, total }. Còn mục này thì nút
  // là "Đăng tiếp" và mở lại app là tự chạy tiếp; studio bấm Dừng thì nằm yên tới khi
  // bấm "Đăng tiếp" hoặc mở lại app.
  cfg.local.unfinished = cfg.local.unfinished || {};
  const paused = new Set();
  const setUnfinished = (key, v) => { if (v) cfg.local.unfinished[key] = v; else delete cfg.local.unfinished[key]; saveCfg(); };
  /** Chạy một lượt đăng, ghi lại phần dở. `t` = { files, done() }. */
  async function track(key, t, fn) {
    paused.delete(key);
    localStop = false;
    const mark = () => setUnfinished(key, { done: Math.min(t.done(), t.total), total: t.total });
    if (t.done() < t.total) mark();
    try { return await fn(); }
    catch (e) {
      if (t.done() < t.total || cfg.local.unfinished[key]) mark();
      if (localStop) {
        paused.add(key);
        throw new Error(`Đã dừng — xong ${Math.min(t.done(), t.total)}/${t.total} ảnh. Bấm “Đăng tiếp” để làm nốt.`);
      }
      throw e;
    }
  }
  const pubLabel = (key, idle) => PUB_BTN[queue.state(key)] || (cfg.local.unfinished[key] ? "Đăng tiếp" : idle);
  const leftNote = (key) => { const u = cfg.local.unfinished[key]; return u && !queue.state(key) ? ` · đăng dở ${u.done}/${u.total} ảnh` : ""; };

  const REG_ERR = {
    other_main_device: (j) => `Studio đã chọn máy “${j.deviceName || "khác"}” làm máy chính. Muốn đổi sang máy này: bấm “Làm lại” (trên máy đó hoặc trên web) rồi chọn lại.`,
    tunnel_not_configured: () => "Máy chủ mstudo chưa cấu hình Cloudflare — báo quản trị mstudo.",
    migration_missing: () => "Máy chủ mstudo chưa cập nhật cơ sở dữ liệu (album_may_studio.sql).",
    device_only: () => "Chỉ đặt được từ app trên máy.",
  };

  async function loadLocalState() {
    const r = await get("/api/desktop/local");
    if (r.status >= 400) throw new Error(r.j?.error || "HTTP " + r.status);
    localState = r.j;
    // Studio bấm "Làm lại" (web / máy khác) → máy này thôi phục vụ ảnh.
    if (cfg.local.secret && !localState.isMain) {
      invoke("local_tunnel_stop").catch(() => {});
      cfg.local = { secret: "", hostname: "", tunnel: "", published: {}, custom: cfg.local.custom || {}, folders: {} };
      saveCfg();
      log("Album từ máy studio: máy này không còn là máy chính — đã dừng phục vụ ảnh.", "warn");
    }
    return localState;
  }

  /** Bật máy chủ ảnh + cloudflared (cài cloudflared nếu chưa có). */
  async function startLocal(installIfMissing) {
    if (!cfg.local.secret) return false;
    await syncRoots();
    await invoke("local_start", { secret: cfg.local.secret, albums: P.albumRoots({ ...cfg.local.published, ...folderPublished() }) });
    let st = await invoke("local_status");
    if (!st.installed) {
      if (!installIfMissing) return false;
      $("localMainBox").textContent = "Đang tải cloudflared (≈ 40 MB, một lần)…";
      await invoke("local_tunnel_install");
    }
    await invoke("local_tunnel_start", { token: cfg.local.tunnel });
    return true;
  }

  async function renderLocalMain() {
    refreshCacheInfo();
    const s = localState?.settings || {};
    const st = await invoke("local_status").catch(() => null);
    const badge = $("localBadge");
    const show = (id, on) => $(id).classList.toggle("hidden", !on);
    if (!localState?.migrated) {
      $("localMainBox").textContent = "Máy chủ mstudo chưa bật tính năng này (thiếu cập nhật cơ sở dữ liệu).";
      badge.textContent = "Chưa sẵn sàng"; show("localRegister", false); show("localReset", false); show("localRestart", false);
      return;
    }
    if (localState.isMain && cfg.local.secret) {
      const on = st?.connected;
      badge.textContent = on ? "Đang phục vụ ảnh" : st?.running ? "Đang kết nối…" : "Đã dừng";
      badge.className = "badge " + (on ? "ok" : "warn");
      $("localMainBox").innerHTML = `Máy này là <b>máy chính</b> · <code>${esc(cfg.local.hostname)}</code><br>`
        + `${st?.albums || 0} album đang phục vụ · ${st?.served || 0} lượt xem · ${st?.served_mb || 0} MB đã gửi trong phiên này.`
        + (on ? "" : `<br><span class="err">Khách đang xem ảnh Drive dự phòng cho tới khi kết nối lại.</span>`);
      show("localRegister", false); show("localReset", true); show("localRestart", true);
      const lg = $("localLog");
      lg.innerHTML = (st?.log || []).map((l) => `<li>${esc(l)}</li>`).join("");
      lg.classList.toggle("hidden", on || !(st?.log || []).length);
    } else if (s.device) {
      badge.textContent = "Máy khác"; badge.className = "badge";
      $("localMainBox").innerHTML = `Máy chính của studio là <b>${esc(s.device.name || "máy khác")}</b>. Chỉ máy đó phục vụ ảnh album. Đổi máy: bấm “Làm lại”.`;
      show("localRegister", false); show("localReset", true); show("localRestart", false);
    } else {
      badge.textContent = "Chưa chọn"; badge.className = "badge";
      $("localMainBox").innerHTML = localState.tunnelConfigured
        ? "Chọn <b>một</b> máy chứa ảnh (máy luôn bật khi khách chọn ảnh). Không đổi được về sau trừ khi làm lại từ đầu."
        : "Máy chủ mstudo chưa cấu hình Cloudflare — báo quản trị mstudo.";
      show("localRegister", !!localState.tunnelConfigured); show("localReset", false); show("localRestart", false);
    }
  }

  function renderLocalSettings() {
    const s = localState?.settings || {};
    $("localDriveSync").checked = s.driveSync !== false;
    $("localDriveSyncHint").textContent = s.driveSync !== false
      ? "Bật: ảnh vẫn tải lên Drive như trước; máy tắt thì khách xem ảnh nét trên Drive."
      : "Tắt: ảnh chỉ ở máy này; máy tắt thì khách xem ảnh thu nhỏ (Drive mstudo). Áp dụng cho hợp đồng chưa có thư mục Drive.";
    document.querySelectorAll("#localModeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.mode === (s.linkMode || "drive")));
    // Gói Photographer Plus: không có Drive của studio → khoá công tắc Drive + kiểu link Drive.
    const locked = localState?.driveAllowed === false;
    $("localDriveSync").disabled = locked;
    document.querySelectorAll("#localModeSeg button").forEach((b) => { b.disabled = locked && b.dataset.mode === "drive"; });
    if (locked) $("localDriveSyncHint").textContent = "Đồng bộ Google Drive của studio chỉ có ở gói Studio. Gói của bạn: album lấy ảnh thẳng từ máy này; máy tắt thì khách xem ảnh thu nhỏ.";
    if (document.activeElement !== $("localFormat")) $("localFormat").value = s.folderFormat || "";
  }

  async function saveSetting(body) {
    const r = await post("/api/desktop/local/settings", body);
    if (r.status >= 400) { say(r.j?.error === "bad_format" ? "Định dạng phải có ít nhất một ô như {khach} hoặc {ma}." : "Chưa lưu được: " + (r.j?.error || r.status)); return false; }
    planCache.clear(); savePlanCache(); // cây thư mục / kiểu link đổi → hỏi lại máy chủ
    await loadLocalState(); renderLocalSettings(); renderLocalContracts();
    return true;
  }
  $("localDriveSync").onchange = async () => {
    const v = $("localDriveSync").checked;
    if (!v && !(await dialog("Tắt đồng bộ Drive: ảnh của hợp đồng MỚI chỉ nằm trên máy này, không tải lên Drive nữa. Máy tắt thì khách chỉ xem được ảnh thu nhỏ.\n\nHợp đồng đã có thư mục Drive vẫn đồng bộ như cũ.", { ok: "Tắt đồng bộ", cancel: "Thôi" }))) {
      $("localDriveSync").checked = true; return;
    }
    await saveSetting({ driveSync: v });
  };
  document.querySelectorAll("#localModeSeg button").forEach((b) => { b.onclick = () => saveSetting({ linkMode: b.dataset.mode }); });
  $("localFormatSave").onclick = async () => {
    const f = $("localFormat").value.trim();
    if (await saveSetting({ folderFormat: f || null })) say(f ? "Đã lưu — hợp đồng mới sẽ dùng tên thư mục theo định dạng này." : "Đã về tên thư mục mặc định.");
  };

  async function refreshCacheInfo() {
    try {
      const c = await invoke("local_cache_info");
      $("localCacheInfo").textContent = c.files ? `${fmtBytes(c.bytes)} · ${c.files.toLocaleString("vi-VN")} ảnh nhỏ` : "Trống";
      $("localCacheClear").disabled = !c.files;
    } catch { $("localCacheInfo").textContent = "—"; }
  }
  $("localCacheClear").onclick = async () => {
    if (localBusy) { say("Đang chuẩn bị ảnh — chờ xong (hoặc bấm Dừng) rồi dọn."); return; }
    const ok = await dialog("Dọn bộ nhớ đệm ảnh nhỏ trên máy này?\n\nẢnh gốc, album và ảnh trên Drive giữ nguyên. Khách mở album, máy tự tạo lại ảnh nhỏ (lần đầu chậm hơn một chút).", { ok: "Dọn", cancel: "Thôi" });
    if (!ok) return;
    $("localCacheClear").disabled = true;
    try {
      const freed = await invoke("local_cache_clear");
      // Ảnh chỉ đánh dấu "cache" (không có bản trên Drive) → lần đăng sau tạo sẵn lại.
      await thumbsReady;
      for (const [k, known] of Object.entries(thumbMem)) {
        const keep = Object.fromEntries(Object.entries(known || {}).filter(([, v]) => !(v && v.id === "cache")));
        if (Object.keys(keep).length !== Object.keys(known || {}).length) await saveKnown(k, keep);
      }
      say(`Đã dọn ${fmtBytes(freed)}.`);
    } catch (e) {
      say("Không dọn được bộ nhớ đệm: " + (e?.message || e));
    }
    await refreshCacheInfo();
  };

  $("localRegister").onclick = async () => {
    const ok = await dialog("Đặt MÁY NÀY làm máy chính chứa ảnh album?\n\nMáy này cần bật khi khách chọn ảnh / xem ảnh nét. Chỉ một máy, không đổi được trừ khi bấm “Làm lại”.", { ok: "Đặt máy này", cancel: "Thôi" });
    if (!ok) return;
    $("localRegister").disabled = true;
    try {
      const r = await post("/api/desktop/local/register");
      if (r.status >= 400) { const f = REG_ERR[r.j?.error]; say(f ? f(r.j) : "Chưa đặt được: " + (r.j?.error || r.status)); return; }
      cfg.local.secret = r.j.secret; cfg.local.hostname = r.j.hostname; cfg.local.tunnel = r.j.tunnelToken;
      saveCfg();
      await loadLocalState();
      await startLocal(true);
      log("Album từ máy studio: máy này là máy chính — " + r.j.hostname);
    } catch (e) {
      say("Chưa đặt được: " + (e?.message || e));
    } finally {
      $("localRegister").disabled = false;
      renderLocalMain(); renderFolders();
    }
  };
  $("localRestart").onclick = async () => {
    try { await invoke("local_tunnel_stop"); await startLocal(true); } catch (e) { say("Lỗi: " + (e?.message || e)); }
    setTimeout(renderLocalMain, 3000);
  };
  $("localReset").onclick = async () => {
    const ok = await dialog("Làm lại máy chính? Đường truyền ảnh của studio bị xoá; album đang dùng link máy studio tạm hiện ảnh Drive cho tới khi máy mới đặt lại và đăng ảnh.", { ok: "Làm lại", cancel: "Thôi" });
    if (!ok) return;
    const r = await post("/api/desktop/local/reset", { confirm: "LAM LAI" });
    if (r.status >= 400) return say("Chưa làm lại được: " + (r.j?.error || r.status));
    invoke("local_tunnel_stop").catch(() => {});
    cfg.local = { secret: "", hostname: "", tunnel: "", published: {}, custom: cfg.local.custom || {}, folders: {} };
    saveCfg();
    await loadLocalState(); renderLocalMain(); renderLocalContracts(); renderFolders();
  };
  $("localReload").onclick = () => localEnter(true);

  let contractsCache = [];
  const modeOf = (c) => P.effectiveMode(c.id, localState?.overrides, localState?.settings?.linkMode);
  // Link gửi khách dùng tên miền của studio (như trên web); chưa có thì địa chỉ mstudo.
  const clientBase = () => (localState?.studioHost ? `https://${localState.studioHost}` : cfg.server);
  const albumLink = (a) => (a.slug ? `${clientBase()}/${a.role === "delivery" ? "album" : "a"}/${a.slug}` : `${cfg.server}/dashboard/albums/${a.id}`);
  const shortPath = (p) => { const parts = String(p).split(/[\\/]/).filter(Boolean); return parts.length > 2 ? "…" + (IS_MAC ? "/" : "\\") + parts.slice(-2).join(IS_MAC ? "/" : "\\") : p; };
  const fmtAt = (t) => new Date(t).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  /** Nhãn trạng thái + một dòng chi tiết ngắn cho mỗi hợp đồng. */
  const pubInfo = (pub, mode) => {
    if (mode !== "local") return { pill: `<span class="pill drive">Link Drive</span>`, text: "Khách xem ảnh trên Google Drive" };
    if (!pub) return { pill: `<span class="pill">Chưa đăng</span>`, text: "Bấm “Đăng ảnh” hoặc chờ app tự đăng" };
    if (!pub.albums?.length) return { pill: `<span class="pill">Chưa có ảnh</span>`, text: `kiểm tra ${fmtAt(pub.at)}` };
    const parts = pub.albums.map((a) => `${a.role === "delivery" ? "Giao khách" : "Chọn ảnh"} ${a.matched ?? a.count}${a.local != null && a.local !== a.matched ? `/${a.local}` : ""} ảnh`);
    if (pub.found != null) parts.push(`thư mục có ${pub.found} ảnh`);
    return { pill: `<span class="pill ok">Đã có album</span>`, text: `${parts.join(" · ")} · đăng ${fmtAt(pub.at)}` };
  };
  const plain = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
  let listFilter = "all";
  let listLimit = 60;
  $("localSearch").oninput = () => { listLimit = 60; renderLocalContracts(); };
  $("localFilter").querySelectorAll("[data-f]").forEach((b) => {
    b.onclick = () => {
      listFilter = b.dataset.f; listLimit = 60;
      $("localFilter").querySelectorAll("[data-f]").forEach((x) => x.classList.toggle("active", x === b));
      renderLocalContracts();
    };
  });
  $("localMore").onclick = () => { listLimit += 60; renderLocalContracts(); };

  const selAlbumOf = (c) => (cfg.local.published[c.id]?.albums || []).find((a) => a.role === "selection") || null;
  /** Chọn thư mục trên máy cho hợp đồng = hợp đồng đó dùng link máy studio. */
  async function useLocalLink(c) {
    if (modeOf(c) === "local") return;
    const r = await post("/api/desktop/local/settings", { contractId: c.id, contractLinkMode: "local" });
    if (r.status >= 400) throw new Error(r.j?.error || r.status);
    planCache.delete(c.id); savePlanCache();
    await loadLocalState();
  }

  const KIND_VI = { jpg: "chỉ JPG", raw: "chỉ RAW", both: "JPG và RAW" };
  /** Ô chọn loại file khách xem — thư mục có cả JPG lẫn RAW. Trả hàm đọc giá trị. */
  function kindsField(body, value) {
    const box = document.createElement("div");
    box.innerHTML = `<label>Khách xem loại file nào</label>
      <div class="seg"><button data-v="jpg">Chỉ JPG</button><button data-v="raw">Chỉ RAW</button><button data-v="both">Cả JPG và RAW</button></div>
      <p class="hint">Thư mục có thể để chung JPG và RAW. Với RAW, khách xem ảnh JPG có sẵn bên trong file; bấm tải thì nhận file RAW.</p>`;
    body.appendChild(box);
    return S.segButtons(box.querySelector(".seg"), P.cleanKinds(value));
  }

  function renderLocalContracts() {
    const box = $("localContracts");
    if (!contractsCache.length) { box.innerHTML = `<p class="muted">Chưa có hợp đồng đã ký.</p>`; $("localCount").textContent = ""; $("localMoreBox").classList.add("hidden"); return; }
    const isMain = localState?.isMain && cfg.local.secret;
    const q = plain($("localSearch").value.trim());
    const hasAlb = (c) => (cfg.local.published[c.id]?.albums || []).length > 0;
    // Có album / có thư mục riêng lên trước, rồi theo ngày chụp gần nhất.
    const rank = (c) => (hasAlb(c) ? 0 : cfg.local.custom[c.id] ? 1 : 2);
    const all = contractsCache
      .filter((c) => !q || plain(S.contractLabel(c)).includes(q) || plain(c.client_phone).includes(q))
      .filter((c) => listFilter === "all" || (listFilter === "album" ? hasAlb(c) : !hasAlb(c)))
      .sort((a, b) => rank(a) - rank(b) || String(b.event_date || "").localeCompare(String(a.event_date || "")));
    $("localCount").textContent = `${all.length}/${contractsCache.length} hợp đồng`;
    $("localMoreBox").classList.toggle("hidden", all.length <= listLimit);
    if (!all.length) { box.innerHTML = `<p class="muted">Không có hợp đồng nào khớp.</p>`; return; }
    box.innerHTML = all.slice(0, listLimit).map((c) => {
      const mode = modeOf(c);
      const own = (localState?.overrides || []).find((o) => o.contract_id === c.id);
      const pub = cfg.local.published[c.id];
      const cu = cfg.local.custom[c.id] || {};
      const folders = [cu.selection && `chọn ảnh: ${shortPath(cu.selection)}`, cu.delivery && `giao khách: ${shortPath(cu.delivery)}`].filter(Boolean).join(" · ");
      const hasAlbum = (pub?.albums || []).length > 0;
      const info = pubInfo(pub, mode);
      return `<div class="item${!hasAlbum && mode === "local" ? " dim" : ""}"><div><div class="item-title">${esc(S.contractLabel(c))}</div><div class="muted">${info.pill}${esc(info.text + leftNote("c:" + c.id))}</div>${folders && mode === "local" ? `<div class="hint">📁 Thư mục riêng — ${esc(folders)}</div>` : ""}${mode === "local" ? warnLine(pub?.warn) : ""}</div>
        <div class="row-gap"><select class="select" data-mode="${esc(c.id)}">
          <option value="" ${!own ? "selected" : ""}>Mặc định (${localState?.settings?.linkMode === "local" ? "máy studio" : "Drive"})</option>
          <option value="drive" ${own?.link_mode === "drive" ? "selected" : ""}>Link Drive</option>
          <option value="local" ${own?.link_mode === "local" ? "selected" : ""}>Link máy studio</option></select>
        ${isMain ? `<button class="btn small" data-dirs="${esc(c.id)}" title="Chọn thư mục ảnh trên máy cho album của hợp đồng">Thư mục…</button>` : ""}${mode === "local" && isMain ? `<button class="btn small primary" data-pub="${esc(c.id)}" ${queue.state("c:" + c.id) === "run" ? "disabled" : ""}>${pubLabel("c:" + c.id, "Đăng ảnh")}</button>` : ""}
        ${selAlbumOf(c) ? `<button class="btn small" data-gather="${esc(c.id)}" title="Chép ảnh khách đã chọn sang thư mục khác">Chép ảnh khách chọn…</button>` : ""}
        ${hasAlbum || c.has_album ? `<button class="btn small" data-set="${esc(c.id)}" title="Số ảnh được chọn, tải ảnh, watermark, mật khẩu…">Cài đặt album…</button>` : ""}
        ${hasAlbum ? `<button class="btn small" data-copy="${esc(c.id)}">Sao chép link</button><button class="btn small" data-open="${esc(c.id)}">Mở album</button>` : ""}</div></div>`;
    }).join("");
    box.querySelectorAll("[data-mode]").forEach((sel) => {
      sel.onchange = async () => {
        await post("/api/desktop/local/settings", { contractId: sel.dataset.mode, contractLinkMode: sel.value || null });
        planCache.delete(sel.dataset.mode);
        await loadLocalState(); renderLocalContracts();
      };
    });
    box.querySelectorAll("[data-gather]").forEach((b) => {
      b.onclick = () => {
        const c = contractsCache.find((x) => x.id === b.dataset.gather);
        S.gatherPicks({ id: selAlbumOf(c).id, contractId: c.id, title: S.contractLabel(c) });
      };
    });
    box.querySelectorAll("[data-set]").forEach((b) => { b.onclick = () => openSettings({ contract: b.dataset.set }); });
    box.querySelectorAll("[data-pub]").forEach((b) => {
      b.onclick = () => togglePublish("c:" + b.dataset.pub);
    });
    box.querySelectorAll("[data-dirs]").forEach((b) => {
      b.onclick = () => pickDirs(b.dataset.dirs);
    });
    box.querySelectorAll("[data-copy]").forEach((b) => {
      b.onclick = async () => {
        const a = await whichAlbum(cfg.local.published[b.dataset.copy]?.albums || [], "Sao chép link album nào?");
        if (a) copyLink(b, a);
      };
    });
    box.querySelectorAll("[data-open]").forEach((b) => {
      b.onclick = () => openAlbums(cfg.local.published[b.dataset.open]?.albums || []);
    });
  }

  /** Nút “Thư mục…” của hợp đồng: chọn thư mục rồi đăng. */
  async function pickDirs(id) {
    const c = contractsCache.find((x) => x.id === id);
    if (!c) return;
    const chosen = await contractFoldersDialog(c);
    if (!chosen) return;
    try { if (chosen.hasFolder) await useLocalLink(c); } catch (e) { say("Chưa đổi được sang link máy studio: " + (e?.message || e)); return; }
    renderLocalContracts();
    if (modeOf(c) === "local") publishByHand("c:" + c.id);
  }

  // Nút đăng theo hàng đợi: đang chờ thì bấm lại để bỏ khỏi hàng.
  const PUB_BTN = { run: "Đang đăng…", wait: "Đang chờ · bỏ" };
  const togglePublish = (key) => { if (queue.state(key) === "wait") queue.drop(key); else publishByHand(key); };

  /** Hợp đồng có hai album (chọn + giao) thì hỏi album nào; bấm huỷ → null. */
  async function whichAlbum(albums, ask) {
    if (albums.length < 2) return albums[0] || null;
    const i = await choose(ask, albums.map((x) => (x.role === "delivery" ? "Album giao khách" : "Album chọn ảnh")));
    return i < 0 ? null : albums[i];
  }
  async function openAlbums(albums) {
    if (!albums.length) return say("Hợp đồng này chưa có album — thư mục chưa có ảnh.");
    const a = await whichAlbum(albums, "Mở album nào?");
    if (!a) return;
    invoke("open_url", { url: albumLink(a) }).catch((e) => say("Không mở được trình duyệt: " + (e?.message || e)));
  }

  // ─── Cài đặt nhanh album (chỉnh ngay trong app, hoặc mở trang cài đặt web) ──
  const SET_ERR = {
    not_found: "album không còn trên mstudo", plan_watermark: "watermark có ở gói Photographer Plus và Studio",
    bad_title: "tên album không hợp lệ", bad_limit: "số ảnh tối đa không hợp lệ", bad_password: "mật khẩu không hợp lệ",
    db_error: "máy chủ đang bận, thử lại sau",
  };
  const setErr = (r) => SET_ERR[r.j?.error] || r.j?.error || r.status;
  /** src: { id } = một album, { contract } = album của hợp đồng (có hai thì hỏi). */
  async function albumSettings(src) {
    const r = await get("/api/desktop/albums/settings?" + (src.id ? `id=${encodeURIComponent(src.id)}` : `contract=${encodeURIComponent(src.contract)}`));
    if (r.status >= 400) return say("Chưa mở được cài đặt album: " + setErr(r));
    const albums = r.j.albums || [];
    if (!albums.length) return say("Hợp đồng này chưa có album. Bấm “Thư mục…” để tạo album từ thư mục ảnh.");
    let a = albums[0];
    if (albums.length > 1) {
      const i = await choose("Cài đặt album nào?", albums.map((x) => x.label || (x.delivery ? "Album giao khách" : "Album chọn ảnh")));
      if (i < 0) return;
      a = albums[i];
    }
    const body = document.createElement("div");
    const sw = (k, label, on) => `<label class="sw-row"><span>${label}</span><input type="checkbox" class="sw" role="switch" data-s="${k}" ${on ? "checked" : ""} /></label>`;
    body.innerHTML = `<input type="text" data-s="title" maxlength="200" aria-label="Tên album" placeholder="Tên album" />
      ${a.delivery ? "" : `<label class="sw-row"><span>Số ảnh được chọn</span><input type="text" inputmode="numeric" class="sw-num" data-s="limit" placeholder="Không giới hạn" /></label>`}
      ${sw("download", "Cho tải ảnh", a.download)}
      ${a.canWatermark ? sw("watermark", "Watermark", a.watermark) + `<input type="text" data-s="watermarkText" maxlength="120" aria-label="Chữ watermark" placeholder="Chữ watermark" />` : ""}
      ${sw("locked", "Mật khẩu", a.hasPassword)}<input type="text" data-s="password" autocomplete="off" aria-label="Mật khẩu" placeholder="${a.hasPassword ? "Mật khẩu mới (để trống là giữ cũ)" : "Nhập mật khẩu"}" />
      ${sw("published", "Xuất bản", a.published)}
      <p class="hint" data-s="err" style="color:var(--danger)"></p>
      <button type="button" class="btn small" data-s="web">Mở cài đặt trên mstudo ↗</button>`;
    const el = (k) => body.querySelector(`[data-s="${k}"]`);
    el("title").value = a.title || "";
    if (el("limit")) el("limit").value = a.selectionLimit || "";
    if (el("watermark")) el("watermarkText").value = a.watermarkText || "";
    // Bật công tắc thì mới hiện ô nhập đi kèm.
    for (const [k, field] of [["watermark", "watermarkText"], ["locked", "password"]]) {
      if (!el(k)) continue;
      const paint = () => el(field).classList.toggle("hidden", !el(k).checked);
      el(k).onchange = paint; paint();
    }
    el("web").onclick = () => invoke("open_url", { url: `${cfg.server}/dashboard/albums/${a.id}?tab=settings` }).catch((e) => say("Không mở được trình duyệt: " + (e?.message || e)));
    // Lỗi (nhập sai, mất mạng) thì giữ hộp thoại để studio khỏi nhập lại.
    await S.formModal(`Cài đặt album · ${a.delivery ? "giao khách" : "chọn ảnh"}`, body, "Lưu", async () => {
      const on = (k) => !!el(k)?.checked;
      if (on("locked") && !a.hasPassword && !el("password").value.trim()) { el("err").textContent = "Nhập mật khẩu, hoặc tắt công tắc Mật khẩu."; return false; }
      const diff = P.settingsDiff(a, {
        title: el("title").value, limit: el("limit")?.value, download: on("download"), published: on("published"),
        watermark: on("watermark"), watermarkText: el("watermarkText")?.value, password: on("locked") ? el("password").value : "", removePassword: !on("locked"),
      });
      if (!diff) return true;
      if (diff.error) { el("err").textContent = diff.error; return false; }
      el("err").textContent = "";
      let w;
      try { w = await post("/api/desktop/albums/settings", { id: a.id, ...diff }); }
      catch (e) { el("err").textContent = "Chưa lưu được: " + (e?.message || e); return false; }
      if (w.status >= 400) { el("err").textContent = "Chưa lưu được: " + setErr(w); return false; }
      const saved = w.j.album;
      for (const f of Object.values(cfg.local.folders || {})) if (f.albumId === a.id && saved?.title) f.title = saved.title;
      saveCfg(); renderFolders();
      log(`Đã lưu cài đặt album “${saved?.title || a.title}”`);
      return true;
    });
  }
  const openSettings = (src) => albumSettings(src).catch((e) => say("Chưa mở được cài đặt album: " + (e?.message || e)));

  /** Chọn thư mục ảnh riêng cho hợp đồng (đè thư mục theo cây hợp đồng). */
  async function contractFoldersDialog(c) {
    const cur = { ...(cfg.local.custom[c.id] || {}) };
    const body = document.createElement("div");
    const row = (role, label) => `<div class="folder-pick"><div><b>${label}</b><div class="muted" data-path="${role}"></div></div><div class="row-gap"><button class="btn small" data-pick="${role}">Chọn…</button><button class="btn small" data-clear="${role}">Mặc định</button></div></div>`;
    body.innerHTML = `<p class="muted">Khách xem ảnh <b>thẳng từ thư mục này trên máy</b> — không cần tải lên Drive (máy tắt thì xem ảnh thu nhỏ). Lấy ảnh trong thư mục và <b>các thư mục con</b> — mỗi thư mục con thành một mục trong album (như thư mục con trên Drive). Để “Mặc định” = thư mục theo cây hợp đồng (JPG Goc / File ChinhSua).</p>${row("selection", "Ảnh cho khách chọn")}${row("delivery", "Ảnh giao khách")}`;
    const paint = () => body.querySelectorAll("[data-path]").forEach((el) => { el.textContent = cur[el.dataset.path] || "Mặc định — thư mục theo hợp đồng"; });
    paint();
    body.querySelectorAll("[data-pick]").forEach((b) => {
      b.onclick = async () => {
        const p = await S.pickFolder(b.dataset.pick === "selection" ? "Thư mục ảnh cho khách chọn" : "Thư mục ảnh giao khách");
        if (p) { cur[b.dataset.pick] = p; paint(); }
      };
    });
    body.querySelectorAll("[data-clear]").forEach((b) => { b.onclick = () => { delete cur[b.dataset.clear]; paint(); }; });
    const kinds = kindsField(body, cur.kinds);
    if (!(await S.formModal(`Thư mục ảnh · ${S.contractLabel(c)}`, body, "Lưu và đăng ảnh"))) return false;
    setCustom(c.id, { ...cur, kinds: kinds() });
    await S.allow(cur.selection, cur.delivery);
    return { hasFolder: !!(cur.selection || cur.delivery) };
  }
  /** Lưu thư mục riêng + loại file khách xem của hợp đồng. */
  function setCustom(id, v) {
    const kinds = P.cleanKinds(v.kinds);
    if (v.selection || v.delivery || kinds !== "jpg") cfg.local.custom[id] = { selection: v.selection || null, delivery: v.delivery || null, kinds };
    else delete cfg.local.custom[id];
    saveCfg();
  }

  async function localEnter(force) {
    try {
      await loadLocalState();
    } catch (e) {
      $("localMainBox").textContent = "Không tải được trạng thái: " + (e?.message || e);
      return;
    }
    renderLocalSettings();
    await renderLocalMain();
    try {
      if (force) await refreshDriveList(true);
      contractsCache = await S.contractsList();
    } catch { /* mất mạng */ }
    renderLocalContracts();
    renderFolders();
  }

  const EMPTY = "Thư mục chưa có ảnh";
  const SAME = "Không có gì mới.";
  const ROLE_VI = { selection: "chọn ảnh", delivery: "giao khách" };
  /** Báo rõ đã xem thư mục nào — studio biết vì sao app không thấy ảnh. */
  const emptyMsg = (scans, thumbMode, kinds) => scans.length
    ? `${EMPTY}${thumbMode ? { jpg: " JPG/PNG", raw: " RAW", both: " JPG hoặc RAW" }[P.cleanKinds(kinds)] : ""} (đã xem: ${scans.map((x) => shortPath(x.abs)).join(", ")}).`
    : `${EMPTY}: hợp đồng không có thư mục chọn ảnh / giao khách — bấm “Thư mục…” để chọn.`;
  /** Bấm đăng mà thư mục không có gì mới: nói rõ app đang xem thư mục nào. */
  const sameNote = (same, scans) => (same ? `Không thấy ảnh mới trong ${scans.map((x) => x.abs).join(", ")}.` : "");
  const PUB_ERR = {
    folder_album: "Hợp đồng này đang dùng album tạo từ thư mục — đăng lại ở mục “Album từ thư mục” bên dưới.",
    not_main_device: "Máy này không còn là máy chính.",
    drive_not_connected: "Chưa kết nối Google Drive của studio — kết nối ở trang Google Drive, hoặc tắt “Đồng bộ ảnh lên Google Drive của studio”.",
    manual_album_mode: "Hợp đồng này đang ở chế độ “Nhập link ảnh riêng” trên mstudo — không lấy ảnh từ máy được.",
  };

  /**
   * Ảnh thu nhỏ: tạo sẵn cache máy chủ ảnh; thumbMode → tải bản 1280px lên Drive
   * mstudo qua phiên tải lên do máy chủ cấp (`target` = { contractId } | { albumId }).
   * Trả bảng local_id → { id, size, mtime } đã có.
   */
  async function prepareThumbs(key, files, thumbMode, target, label, onBatch) {
    const known = { ...knownOf(key) };
    // Bản "cache" (ảnh lúc chưa cần ảnh thu nhỏ trên Drive) không tính là đã có ảnh thu nhỏ.
    // Ảnh đổi mục (thêm / đổi tên thư mục con) KHÔNG tải lại: máy chủ tự chuyển mục, giữ lượt chọn.
    const need = thumbMode
      ? P.thumbsNeeded(files, Object.fromEntries(Object.entries(known).filter(([, v]) => v.id !== "cache")))
      : P.thumbsNeeded(files, known);
    if (!need.length) return known;
    localBusy = true;
    localStop = false;
    // Tiến trình cả album (không theo từng đợt 50 ảnh): cộng dồn số ảnh/byte các đợt trước.
    const prog = P.overallProgress(need.length, need.reduce((a, f) => a + (Number(f.size) || 0), 0));
    const title = `Chuẩn bị ảnh nhỏ · ${label}`;
    let liveNote = ""; // đăng dần: "đã lên album 300/2628"
    const setTitle = () => { $("localProgTitle").textContent = title + (liveNote ? " · " + liveNote : "") + (queue.waiting() ? ` · còn ${queue.waiting()} album chờ` : ""); };
    localTitle = setTitle;
    const ui = {
      show() { localUI.show(title); localUI.update(prog.map({ done: 0, bytes: 0 }), prog.t0); setTitle(); },
      update(p) { localUI.update(prog.map(p), prog.t0); },
      hide() { /* ẩn khi xong cả album */ },
    };
    // Phiên tải ảnh thu nhỏ của đợt SAU xin trước trong lúc máy đang xử lý đợt này
    // (máy chủ mất 1–2 giây mỗi đợt) — CPU không phải ngồi chờ mạng giữa hai đợt.
    const BATCH = 50;
    const askSessions = async (part) => {
      if (!thumbMode) return part.map(() => "");
      // Mạng chập chờn / máy chủ bận: thử lại vài lần rồi mới bỏ cả album.
      let r;
      for (let n = 0; ; n++) {
        try { r = await post("/api/desktop/local/upload-sessions", { ...target, names: part.map((f) => f.name), sections: part.map((f) => f.section || null), roles: part.map((f) => f.role) }); }
        catch (e) { if (n >= 3 || localStop) throw e; }
        if (r && (r.status < 500 || r.status === 503 || n >= 3 || localStop)) break;
        r = null;
        await new Promise((ok) => setTimeout(ok, 2000 * (n + 1)));
      }
      if (r.status >= 400) throw new Error(r.j?.error === "mstudo_drive_not_connected" ? "Drive của mstudo chưa kết nối — báo quản trị mstudo." : "Không tạo được phiên tải ảnh thu nhỏ: " + (r.j?.error || r.status));
      sessionWhy = r.j.reason || sessionWhy;
      return r.j.sessions || [];
    };
    let sessionWhy = "";
    const quiet = (p) => { p.catch(() => {}); return p; }; // lỗi đọc ở lượt await, không báo "unhandled"
    fails[key] = {}; // local_id → lý do chưa tải được
    let nextSessions = quiet(askSessions(need.slice(0, BATCH)));
    let publishing = null; // lượt đăng dần đang chạy (không chặn đợt kế tiếp)
    try {
      for (let i = 0; i < need.length; i += BATCH) {
        if (localStop) throw new Error("Đã dừng.");
        const part = need.slice(i, i + BATCH);
        const sessions = await nextSessions;
        const after = need.slice(i + BATCH, i + 2 * BATCH);
        nextSessions = after.length ? quiet(askSessions(after)) : Promise.resolve([]);
        const jobs = part.map((f, n) => ({ src: f.path, dst_dir: sessions[n] || "", name: f.name }));
        // Một đợt hỏng (ảnh lỗi làm lệnh gãy) không được chặn các đợt sau.
        let res = [];
        try { res = await S.runTask("local-" + key, ui, title, "local_prepare", { jobs: thumbMode ? jobs.filter((x) => x.dst_dir) : jobs }); }
        catch (e) { console.warn("chuẩn bị ảnh nhỏ", e); part.forEach((f) => { fails[key][f.local_id] = String(e?.message || e); }); }
        if (thumbMode) part.forEach((f, n) => { if (!sessions[n]) fails[key][f.local_id] = sessionWhy || "network"; });
        for (const r of res) if (r.status === "error" && r.error !== "cancelled") { const f = part.find((x) => x.path === r.src); if (f) fails[key][f.local_id] = r.error; }
        prog.next(part.length, part.reduce((a, f) => a + (Number(f.size) || 0), 0));
        for (const r of res) {
          const f = part.find((x) => x.path === r.src);
          if (f && r.status !== "error" && (!thumbMode || r.dest)) known[f.local_id] = { id: thumbMode ? r.dest : "cache", size: f.size, mtime: f.mtime, ...(thumbMode && f.section ? { section: f.section } : {}) };
        }
        // Lưu ngay sau mỗi đợt: tắt máy / mất điện giữa chừng thì lần đăng sau
        // (tự đăng lại mỗi 4 phút, hoặc bấm tay) làm tiếp từ đợt chưa xong.
        await saveKnown(key, known);
        if (localStop || res.some((r) => r.error === "cancelled")) throw new Error("Đã dừng.");
        // Đăng dần: ảnh xong tới đâu lên album tới đó (lỗi lượt này thì thôi, lượt sau / cuối đăng lại).
        // Chạy song song với đợt kế tiếp; lượt trước chưa xong thì bỏ qua lượt này.
        if (onBatch && i + BATCH < need.length && !publishing) {
          const left = need.length - (i + part.length);
          publishing = Promise.resolve(onBatch({ ...known }, left))
            .then((note) => { if (typeof note === "string") { liveNote = note; setTitle(); } })
            .catch((e) => console.warn("đăng dần", e))
            .finally(() => { publishing = null; });
        }
      }
    } finally {
      // Lượt đăng dần còn chạy phải xong TRƯỚC lượt đăng cuối, kẻo nó ghi đè danh sách đủ.
      if (publishing) await publishing;
      localBusy = false;
      localTitle = null;
      localUI.hide();
      await saveKnown(key, known);
      refreshCacheInfo();
    }
    return known;
  }

  /** strict: album đã có ảnh → thư mục nào không mở được cũng báo lỗi (cây hợp đồng mới thì có thể chưa tạo). */
  const fails = {}; // khoá sổ ảnh nhỏ → { local_id: lỗi } của lượt chạy gần nhất
  /** Phần "N ảnh chưa lên: lý do (vd DSC1.JPG)" — gom theo lý do. */
  function failNote(key, list) {
    if (!list.length) return "";
    const by = new Map();
    for (const f of list) { const w = P.uploadWhy(fails[key]?.[f.local_id]); by.set(w, [...(by.get(w) || []), f.name]); }
    return [...by].map(([w, n]) => `${n.length} ảnh chưa tải lên được: ${w} (vd ${n[0]})`).join("; ") + ". App sẽ thử lại.";
  }
  const warnLine = (t) => (t ? `<div class="hint err">⚠ ${esc(t)}</div>` : "");
  async function scanAll(scans, strict, { manual, skips = {} } = {}) {
    const out = [];
    const read = (sc) => invoke("media_scan", { path: sc.abs, recursive: !!sc.sub, withMeta: false });
    for (const sc of scans) {
      let files = [];
      try { files = await read(sc); }
      catch {
        // Không mở được (ổ rời chưa cắm, ổ mạng rớt, thư mục đổi tên) KHÁC với thư mục trống:
        // đăng danh sách rỗng là xoá hết ảnh + lượt chọn của khách trong album.
        if (sc.sub || strict) throw new Error(`Không mở được thư mục ${sc.abs} — kiểm tra ổ đĩa / tên thư mục. Ảnh trong album giữ nguyên.`);
        files = [];
      }
      // Bản ảnh khách chọn đã chép cho thợ chỉnh (“Khach Chon” / thư mục studio chọn) — không đăng lại vào album.
      const all = files.length;
      files = files.filter((f) => !S.isPickCopy(f.path, sc.abs));
      if (all > files.length) skips.copy = (skips.copy || 0) + all - files.length;
      // Bấm tay: ảnh vừa chép / vừa xuất vẫn lấy ngay nếu sau 3 giây file không đổi nữa
      // (tự đăng định kỳ thì chờ file yên 1 phút). Chép xong mới đổi ngày → lượt sau tự đăng lại.
      if (manual && files.some((f) => Math.abs(Date.now() - f.mtime_ms) < 60_000)) {
        await new Promise((ok) => setTimeout(ok, 3000));
        const again = new Map((await read(sc).catch(() => [])).map((f) => [f.path, f]));
        files = files.map((f) => { const g = again.get(f.path); return { ...f, settled: !!g && g.size === f.size && g.mtime_ms === f.mtime_ms }; });
      }
      // sub: thư mục tự chọn → thư mục con thành mục album (tên mục gốc = tên thư mục).
      out.push({ dir: sc.dir, role: sc.role, files, rootName: sc.sub ? String(sc.abs).split(/[\\/]/).filter(Boolean).pop() || "Ảnh" : null });
    }
    return out;
  }

  async function restartServer() {
    await syncRoots();
    await invoke("local_start", { secret: cfg.local.secret, albums: P.albumRoots({ ...cfg.local.published, ...folderPublished() }) });
  }

  /**
   * Đăng ảnh một hợp đồng: quét thư mục album (thư mục riêng studio chọn, hoặc
   * thư mục theo cây hợp đồng) → (tắt đồng bộ Drive) tạo + tải ảnh thu nhỏ lên
   * Drive mstudo → báo máy chủ → bật phục vụ album. Trả câu báo kết quả.
   * `manual` = studio bấm tay (luôn đăng lại).
   */
  /**
   * MỘT lượt đăng mỗi lúc. Hai lượt cùng chạy (tự đăng định kỳ + studio bấm “Đăng
   * ảnh”, hay bấm hai lần) sẽ cùng tải ảnh nhỏ lên → mỗi ảnh hai bản, mỗi mục hai
   * lần trong album. Album bấm sau xếp hàng (P.publishQueue), tự chạy khi album trước xong.
   */
  const publishContract = (c, manual) => queue.add("c:" + c.id, S.contractLabel(c), () => publishContractNow(c, manual));

  /** Studio bấm đăng: vào hàng đợi, xong thì hiện thẻ kết quả kèm nút sao chép link. */
  function publishByHand(key) {
    const id = key.slice(2);
    const isFolder = key[0] === "f";
    const c = isFolder ? null : contractsCache.find((x) => x.id === id);
    if (!isFolder && !c) return say("Không còn thấy hợp đồng này — bấm “Tải lại”.");
    const title = isFolder ? cfg.local.folders[id]?.title || "album" : S.contractLabel(c);
    (isFolder ? publishFolder(id, true) : publishContract(c, true)).then((msg) => {
      if (msg === undefined) return; // đã bỏ khỏi hàng chờ
      const f = cfg.local.folders[id];
      // Album chưa có ảnh thì không đưa link: khách mở ra chỉ thấy album trống.
      const albums = isFolder
        ? (f && f.count ? [{ id: f.albumId, slug: f.slug, role: f.role }] : [])
        : (cfg.local.published[id]?.albums || []).filter((a) => (a.matched ?? a.count) > 0);
      showDone({ key, title, msg, albums });
    }, (e) => showDone({ key, title, msg: (/^Đã dừng/.test(e?.message) ? "" : "Chưa đăng được: ") + (e?.message || e), bad: true })).finally(renderPublish);
  }

  async function copyLink(btn, a) {
    const url = albumLink(a);
    const old = btn.textContent;
    try { await navigator.clipboard.writeText(url); btn.textContent = "Đã chép ✓"; setTimeout(() => { btn.textContent = old; }, 1800); }
    catch { say("Link album:\n" + url); }
  }

  /** Thẻ "đăng xong" ở góc màn hình — nằm yên tới khi studio đóng, không chặn album kế. */
  function showDone({ key, title, msg, albums = [], bad = false }) {
    let box = document.querySelector(".done-box");
    if (!box) { box = document.createElement("div"); box.className = "done-box"; document.body.appendChild(box); }
    box.querySelector(`[data-key="${CSS.escape(key)}"]`)?.remove(); // đăng lại cùng album: thay thẻ cũ
    const el = document.createElement("div");
    el.className = "done-card" + (bad ? " bad" : "");
    el.dataset.key = key;
    el.innerHTML = `<button class="done-x" aria-label="Đóng">×</button><div class="item-title">${esc(title)}</div><div class="muted">${esc(msg)}</div><div class="row-gap"></div>`;
    el.querySelector(".done-x").onclick = () => el.remove();
    const row = el.querySelector(".row-gap");
    const add = (label, cls, fn) => { const b = document.createElement("button"); b.className = "btn small" + cls; b.textContent = label; b.onclick = () => fn(b); row.appendChild(b); };
    for (const a of albums) add(albums.length > 1 ? `Sao chép link ${ROLE_VI[a.role]}` : "Sao chép link", " primary", (b) => copyLink(b, a));
    if (albums.length) add("Cài đặt album…", "", () => openSettings(key[0] === "f" ? { id: albums[0].id } : { contract: key.slice(2) }));
    if (bad) add(cfg.local.unfinished[key] ? "Đăng tiếp" : "Đăng lại", cfg.local.unfinished[key] ? " primary" : "", () => { el.remove(); publishByHand(key); });
    if (bad && /^Chưa đăng được: (Không mở được thư mục|album giữ nguyên)/.test(msg)) add("Chọn lại thư mục…", " primary", () => { el.remove(); (key[0] === "f" ? relinkFolder : pickDirs)(key.slice(2)); });
    box.prepend(el);
    while (box.children.length > 8) box.lastElementChild.remove();
  }
  async function publishContractNow(c, manual) {
    if (!cfg.local.secret) throw new Error("Máy này chưa là máy chính.");
    const plan = await getPlan(c.id, planKey(c), manual);
    if (plan.skip) throw new Error(driveSkipReason(plan.skip));
    const custom = cfg.local.custom[c.id];
    const base = cfg.mediaDir ? join(cfg.mediaDir, ...(plan.pathSegments || [])) : null;
    if (!base && !(custom && (custom.selection || custom.delivery))) {
      throw new Error("Chưa có thư mục ảnh — chọn thư mục gốc ở trang Google Drive, hoặc bấm “Thư mục…” để chọn riêng cho hợp đồng này.");
    }
    const thumbMode = plan.driveSync === false;
    const { scans, roots } = P.contractSources({ tree: plan.tree, thumbMode, base, custom, join });
    // Thư mục riêng không được tải lên Drive studio → vai đó lấy ảnh thẳng từ máy
    // (ảnh thu nhỏ lên Drive mstudo làm dự phòng), dù đang bật đồng bộ Drive.
    const thumbRoles = ["selection", "delivery"].filter((r) => thumbMode || (custom && custom[r]));
    const old = cfg.local.published[c.id];
    // Cây hợp đồng: chỉ báo lỗi khi cả thư mục gốc hợp đồng không mở được (thư mục con có thể chưa tạo).
    const lost = !!base && (old?.albums || []).some((a) => (a.matched ?? a.count) > 0) && !(await invoke("path_exists", { path: base }).catch(() => true));
    const skips = {};
    const scanned = await scanAll(scans, lost, { manual, skips });
    const isThumb = (x) => thumbRoles.includes(x.role);
    const files = [
      ...P.publishFiles(scanned.filter((x) => !isThumb(x)), { thumbMode: false }),
      ...P.publishFiles(scanned.filter(isThumb), { thumbMode: true, kinds: custom?.kinds, skips }),
    ];
    // Album id trong chữ ký: hợp đồng vừa có album (sang "đang thực hiện") → đăng lại.
    const sig = P.signature(files) + "|" + roots.map((r) => r.base + (r.mount || "")).join(",") + "|" + (plan.selectionAlbumId || "") + (plan.galleryAlbumId || "");
    const prev = cfg.local.published[c.id];
    if (!manual && prev && prev.sig === sig) return SAME;
    // Chưa có ảnh và chưa từng có album → không gọi máy chủ (không tạo album rỗng).
    const hadAlbums = (prev?.albums || []).length > 0 || plan.selectionAlbumId || plan.galleryAlbumId;
    if (!files.length && !hadAlbums) {
      cfg.local.published[c.id] = { roots, albums: [], sig, at: Date.now() };
      saveCfg();
      return emptyMsg(scans, thumbMode, custom?.kinds);
    }
    // Hợp đồng mới không tự có album: chờ studio bấm đăng / chọn thư mục / dán link —
    // chưa có album thì chưa tải ảnh nhỏ lên.
    if (!manual && plan.autoAlbum === false && !hadAlbums) {
      return `${files.length} ảnh trên máy, hợp đồng chưa có album. Bấm “Đăng ảnh” hoặc “Thư mục…” khi muốn tạo album.`;
    }

    const key = "c:" + c.id;
    const baseOf = (list) => list.map((r) => r.base + (r.mount || "")).join("|");
    await matchLedger(c.id, files, scans, { manual, moved: !!prev?.roots?.length && baseOf(prev.roots) !== baseOf(roots) });
    const tFiles = files.filter(isThumb);
    const dFiles = files.filter((f) => !isThumb(f));
    const label = S.contractLabel(c);
    const listOf = (known) => {
      const has = (f) => known[f.local_id]?.id && known[f.local_id].id !== "cache";
      return [
        ...dFiles.map((f) => ({ local_id: f.local_id, role: f.role, name: f.name, thumb_id: null })),
        ...tFiles.filter(has).map((f) => ({ local_id: f.local_id, role: f.role, name: f.name, thumb_id: known[f.local_id].id, section: f.section || null })),
      ];
    };
    const send = (list, pending) => post("/api/desktop/local/publish", { contractId: c.id, files: list, create: !!manual, thumbRoles, pending });
    // Album lớn: ảnh xong tới đâu lên album tới đó (P.livePublisher: lượt đầu ngay, sau đó ~20 giây/lượt),
    // kèm số ảnh còn lại theo vai để trang khách báo "đang tải thêm N ảnh".
    const live = P.livePublisher(async (known, left) => {
      const list = listOf(known);
      const pending = { selection: 0, delivery: 0 };
      const on = new Set(list.map((x) => x.local_id));
      for (const f of tFiles) if (!on.has(f.local_id)) pending[f.role]++;
      if (!list.length) return;
      const r = await send(list, left > 0 ? pending : 0);
      if (r.status >= 400) return;
      const prevIds = (cfg.local.published[c.id]?.albums || []).map((a) => a.id).join(",");
      const albums = r.j.albums || [];
      cfg.local.published[c.id] = { ...(cfg.local.published[c.id] || {}), roots, albums, sig: "", at: Date.now() };
      saveCfg();
      if (albums.map((a) => a.id).join(",") !== prevIds) await restartServer();
      return `đã lên album ${list.length - dFiles.length}/${tFiles.length}`;
    });
    const doneT = () => { const k = knownOf(c.id); return tFiles.filter((f) => k[f.local_id]?.id && k[f.local_id].id !== "cache").length; };
    let known = {};
    try {
      known = await track(key, { total: tFiles.length, done: doneT }, async () => {
        if (dFiles.length) await prepareThumbs(c.id, dFiles, false, { contractId: c.id }, label);
        return tFiles.length ? prepareThumbs(c.id, tFiles, true, { contractId: c.id }, label, live) : {};
      });
    } catch (e) {
      // Dừng / lỗi giữa chừng sau khi đã đăng dần: chốt phần đã xong, bỏ báo "đang tải thêm".
      if (live.fired()) await send(listOf(knownOf(c.id)), 0).catch(() => {});
      throw e;
    }
    const hasThumb = (f) => known[f.local_id]?.id && known[f.local_id].id !== "cache";
    const list = listOf(known);
    const r = await send(list, 0);
    if (r.status >= 400) throw new Error(PUB_ERR[r.j?.error] || "Máy chủ từ chối: " + (r.j?.error || r.status));
    const albums = r.j.albums || [];
    const waiting = r.j.waiting || [];
    // Kiểu Drive: ảnh chưa lên Drive hết → chưa ghép đủ; không chốt chữ ký để lượt sau ghép tiếp.
    // Thử ghép tiếp tối đa 6 giờ (tên file khác nhau thì không bao giờ ghép đủ).
    const pendingDrive = r.j.fallback === "drive" && albums.some((a) => a.local != null && a.matched < a.local);
    const pendingSince = pendingDrive ? (prev?.pendingSince || Date.now()) : 0;
    const retry = pendingDrive && Date.now() - pendingSince < 6 * 3600_000;
    const skipped = tFiles.filter((f) => !hasThumb(f)).length;
    const again = retrySkipped(prev, sig, skipped);
    cfg.local.published[c.id] = { roots, albums, sig: retry || again.again ? "" : sig, at: Date.now(), ...again.keep, ...(pendingSince ? { pendingSince } : {}) };
    setUnfinished(key, null);
    await restartServer();
    const parts = [];
    if (!files.length) parts.push(emptyMsg(scans, thumbMode, custom?.kinds));
    else if (albums.length) {
      const secsOf = (role) => [...new Set(list.filter((x) => x.role === role && x.section).map((x) => x.section))];
      parts.push(`Đã đăng — ${albums.map((a) => { const sc = secsOf(a.role); return `album ${ROLE_VI[a.role]}: ${a.matched}/${a.local ?? a.count} ảnh${sc.length ? ` (${sc.length} mục: ${sc.join(", ")})` : ""}`; }).join(", ")}.`);
      if (pendingDrive) parts.push("Ảnh chưa lên Google Drive hết — app tự ghép thêm sau khi đồng bộ Drive xong.");
    }
    const warn = [failNote(c.id, tFiles.filter((f) => !hasThumb(f))), P.skipNote(skips)].filter(Boolean).join(" ");
    Object.assign(cfg.local.published[c.id], { found: files.length, warn });
    saveCfg();
    if (files.length) parts.push(sameNote(!!prev?.sig && prev.sig === sig, scans), warn);
    if (waiting.length) {
      const n = files.filter((f) => waiting.includes(f.role)).length;
      parts.push(manual
        ? `${n} ảnh ${waiting.map((w) => ROLE_VI[w]).join(" / ")} chưa lên album: album chuyển sang giao khách trên mstudo thì ảnh này mới hiện.`
        : `${n} ảnh ${waiting.map((w) => ROLE_VI[w]).join(" / ")} trên máy nhưng hợp đồng chưa có album. Bấm “Đăng ảnh” để tạo.`);
    }
    return parts.filter(Boolean).join(" ") || emptyMsg(scans, thumbMode, custom?.kinds);
  }

  // ─── Album từ thư mục (không hợp đồng) ───────────────────────────────────
  // cfg.local.folders[key] = { path, title, role, kinds, albumId, slug, sig, count, at, contract? }
  function folderPublished() {
    const out = {};
    for (const [k, f] of Object.entries(cfg.local.folders || {})) {
      if (f.albumId) out["f:" + k] = { roots: [{ base: f.path, mount: P.MOUNT.folder }], albums: [{ id: f.albumId, role: f.role, slug: f.slug }] };
    }
    return out;
  }

  /** Còn ảnh chưa tải được: để app tự thử lại, tối đa 5 lượt với cùng bộ ảnh (ảnh hỏng thật thì thôi). */
  function retrySkipped(prev, sig, skipped) {
    if (!skipped) return { again: false, keep: {} };
    const tries = (prev?.trySig === sig ? prev.tries || 0 : 0) + 1;
    return { again: tries < 5, keep: { trySig: sig, tries } };
  }

  const publishFolder = (key, manual) => queue.add("f:" + key, cfg.local.folders[key]?.title || "album", () => publishFolderNow(key, manual));
  async function publishFolderNow(key, manual) {
    const f = cfg.local.folders[key];
    if (!f) return SAME;
    if (!cfg.local.secret) throw new Error("Máy này chưa là máy chính.");
    const skips = {};
    const scans = [{ abs: f.path, dir: P.MOUNT.folder, role: f.role, sub: true }];
    const scanned = await scanAll(scans, false, { manual, skips });
    const files = P.publishFiles(scanned, { thumbMode: true, kinds: f.kinds, skips });
    const same = !!f.sig && f.sig === P.signature(files);
    const sig = P.signature(files);
    if (!manual && f.sig === sig) return SAME;
    try { await matchLedger("f:" + key, files, scans, { manual, moved: !!f.base && f.base !== f.path }); }
    catch (e) { if (e.kept && f.base && f.base !== f.path) { f.path = f.base; saveCfg(); await S.allow(f.path); } throw e; }
    f.base = f.path; saveCfg();
    const listOf = (known) => files
      .filter((x) => known[x.local_id]?.id)
      .map((x) => ({ local_id: x.local_id, role: f.role, name: x.name, thumb_id: known[x.local_id].id, section: x.section || null }));
    // Đăng dần như hợp đồng (xem publishContract).
    const live = P.livePublisher(async (known, left) => {
      const part = listOf(known);
      if (!part.length) return;
      const r = await post("/api/desktop/local/publish", { albumId: f.albumId, files: part, pending: left > 0 ? files.length - part.length : 0 });
      if (r.status >= 400) return;
      Object.assign(f, { count: part.length, at: Date.now(), sig: "" });
      saveCfg();
      renderFolders();
      return `đã lên album ${part.length}/${files.length}`;
    });
    let known;
    try {
      known = await track("f:" + key, { total: files.length, done: () => listOf(knownOf("f:" + key)).length },
        () => prepareThumbs("f:" + key, files, true, { albumId: f.albumId }, f.title, live));
    } catch (e) {
      if (live.fired()) await post("/api/desktop/local/publish", { albumId: f.albumId, files: listOf(knownOf("f:" + key)), pending: 0 }).catch(() => {});
      throw e;
    }
    const list = listOf(known);
    const r = await post("/api/desktop/local/publish", { albumId: f.albumId, files: list, pending: 0 });
    if (r.status === 404) throw new Error("Album này đã bị xoá trên mstudo — bấm “Bỏ” để xoá khỏi danh sách.");
    if (r.status >= 400) throw new Error(r.j?.error === "not_main_device" ? "Máy này không còn là máy chính." : "Máy chủ từ chối: " + (r.j?.error || r.status));
    const a = (r.j.albums || [])[0];
    const skipped = files.length - list.length;
    const again = retrySkipped(f, sig, skipped);
    Object.assign(f, { sig: again.again ? "" : sig, count: list.length, at: Date.now(), slug: a?.slug || f.slug, trySig: "", tries: 0, ...again.keep });
    setUnfinished("f:" + key, null);
    await restartServer();
    const secs = [...new Set(list.map((x) => x.section).filter(Boolean))];
    const warn = [failNote("f:" + key, files.filter((x) => !known[x.local_id]?.id)), P.skipNote(skips)].filter(Boolean).join(" ");
    Object.assign(f, { found: files.length, warn });
    saveCfg();
    const more = [sameNote(same, [{ abs: f.path }]), warn].filter(Boolean).map((x) => " " + x).join("");
    return list.length ? `Đã đăng ${list.length} ảnh${secs.length ? ` · ${secs.length} mục: ${secs.join(", ")}` : ""}.${more}` : files.length ? `Chưa lên được ảnh nào.${more}` : emptyMsg([{ abs: f.path }], true, f.kinds);
  }

  /** Album từ thư mục: trỏ sang thư mục đã đổi tên / chuyển ổ đĩa rồi đăng lại (cùng album, cùng link). */
  async function relinkFolder(k) {
    const f = cfg.local.folders[k];
    if (!f) return;
    const path = await S.pickFolder(`Chọn lại thư mục ảnh của “${f.title}”`);
    if (!path || path === f.path || queue.state("f:" + k) === "run") return;
    f.base = f.base || f.path;
    f.path = path;
    saveCfg();
    await S.allow(path);
    renderFolders();
    publishByHand("f:" + k);
  }

  function renderFolders() {
    const box = $("localFolders");
    if (!box) return;
    const isMain = localState?.isMain && cfg.local.secret;
    $("localFolderAdd").disabled = !isMain;
    const list = Object.entries(cfg.local.folders || {});
    if (!list.length) { box.innerHTML = `<p class="muted">${isMain ? "Chưa có album nào." : "Đặt máy này làm máy chính trước."}</p>`; return; }
    box.innerHTML = list.map(([k, f]) => `<div class="item"><div><div class="item-title">${esc(f.title)} <span class="hint">· ${f.role === "delivery" ? "giao khách" : "chọn ảnh"}${f.contract ? ` · hợp đồng ${esc(f.contract)}` : ""}</span></div>
      <div class="muted">${esc(shortPath(f.path))} · ${KIND_VI[P.cleanKinds(f.kinds)]} · ${f.at ? `${f.count || 0} ảnh · đăng lúc ${new Date(f.at).toLocaleString("vi-VN")}` : "chưa đăng"}${f.found != null && f.found !== f.count ? ` · thư mục có ${f.found} ảnh` : ""}${leftNote("f:" + k)}</div>${warnLine(f.warn)}</div>
      <div class="row-gap">${isMain ? `<button class="btn small primary" data-fpub="${esc(k)}" ${queue.state("f:" + k) === "run" ? "disabled" : ""}>${pubLabel("f:" + k, f.at ? "Đăng lại" : "Đăng ảnh")}</button><button class="btn small" data-fdir="${esc(k)}" ${queue.state("f:" + k) === "run" ? "disabled" : ""} title="Thư mục đã đổi tên / chuyển ổ đĩa: chọn lại, giữ nguyên link và lượt chọn">Đổi thư mục…</button><button class="btn small" data-fkind="${esc(k)}">Loại file…</button>` : ""}${f.role !== "delivery" ? `<button class="btn small" data-fgather="${esc(k)}" title="Chép ảnh khách đã chọn sang thư mục khác">Chép ảnh khách chọn…</button>` : ""}<button class="btn small" data-fset="${esc(k)}" title="Số ảnh được chọn, tải ảnh, watermark, mật khẩu…">Cài đặt album…</button><button class="btn small" data-fcopy="${esc(k)}">Sao chép link</button><button class="btn small" data-fopen="${esc(k)}">Mở album</button><button class="btn small danger" data-fdel="${esc(k)}">Bỏ</button></div></div>`).join("");
    box.querySelectorAll("[data-fpub]").forEach((b) => { b.onclick = () => togglePublish("f:" + b.dataset.fpub); });
    box.querySelectorAll("[data-fdir]").forEach((b) => { b.onclick = () => relinkFolder(b.dataset.fdir); });
    box.querySelectorAll("[data-fkind]").forEach((b) => {
      b.onclick = async () => {
        const f = cfg.local.folders[b.dataset.fkind];
        const body = document.createElement("div");
        const kinds = kindsField(body, f.kinds);
        if (!(await S.formModal(`Loại file · ${f.title}`, body, "Lưu và đăng lại"))) return;
        f.kinds = kinds(); saveCfg(); renderFolders();
        publishByHand("f:" + b.dataset.fkind);
      };
    });
    box.querySelectorAll("[data-fgather]").forEach((b) => {
      b.onclick = () => { const f = cfg.local.folders[b.dataset.fgather]; S.gatherPicks({ id: f.albumId, title: f.title }); };
    });
    box.querySelectorAll("[data-fset]").forEach((b) => { b.onclick = () => openSettings({ id: cfg.local.folders[b.dataset.fset].albumId }); });
    const albumOf = (k) => { const f = cfg.local.folders[k]; return { id: f.albumId, slug: f.slug, role: f.role }; };
    box.querySelectorAll("[data-fopen]").forEach((b) => { b.onclick = () => invoke("open_url", { url: albumLink(albumOf(b.dataset.fopen)) }).catch(() => {}); });
    box.querySelectorAll("[data-fcopy]").forEach((b) => { b.onclick = () => copyLink(b, albumOf(b.dataset.fcopy)); });
    box.querySelectorAll("[data-fdel]").forEach((b) => {
      b.onclick = async () => {
        const f = cfg.local.folders[b.dataset.fdel];
        if (!(await dialog(`Bỏ “${f.title}” khỏi danh sách? Máy này thôi phục vụ ảnh thư mục đó; album trên mstudo vẫn còn (khách xem ảnh thu nhỏ). Xoá hẳn album thì xoá trên web mstudo.`, { ok: "Bỏ", cancel: "Thôi" }))) return;
        queue.drop("f:" + b.dataset.fdel);
        delete cfg.local.folders[b.dataset.fdel];
        delete cfg.local.unfinished["f:" + b.dataset.fdel];
        saveCfg(); renderFolders();
        if (cfg.local.secret) restartServer().catch(() => {});
      };
    });
  }

  const ADD_ERR = {
    not_main_device: "máy này không còn là máy chính", has_album: "hợp đồng này vừa có album rồi",
    too_many: "hợp đồng này đã đủ số album", not_migrated: "máy chủ chưa cập nhật cơ sở dữ liệu", no_photo_work: "hợp đồng makeup / thuê đồ không có album ảnh",
  };
  $("localFolderAdd").onclick = async () => {
    if (!(localState?.isMain && cfg.local.secret)) return say("Đặt máy này làm máy chính trước.");
    const path = await S.pickFolder("Chọn thư mục ảnh để tạo album");
    if (!path) return;
    const name = String(path).split(/[\\/]/).filter(Boolean).pop() || "Album";
    // Loại “nhập link riêng” do máy chủ liệt kê (không nằm trong danh sách đồng bộ),
    // loại còn lại lấy từ danh sách hợp đồng của app. Hợp đồng đã có album (đính hôn)
    // vẫn chọn được để thêm album cho sự kiện khác (đám cưới) khi máy chủ hỗ trợ.
    const open = await get("/api/desktop/local/folder-album?extra=1").catch(() => null);
    const canExtra = !!open?.j?.extra;
    const manualList = open && open.status < 400 && Array.isArray(open.j.contracts) ? open.j.contracts : [];
    const hasAlb = (c) => (cfg.local.published[c.id]?.albums || []).length > 0;
    const treeList = contractsCache.filter((c) => canExtra || !hasAlb(c));
    const body = document.createElement("div");
    body.innerHTML = `<p class="muted">${esc(path)}</p><label>Tên album (khách thấy tên này)</label><input type="text" id="fTitle" maxlength="120" /><label style="margin-top:10px">Loại album</label>
      <div class="seg" id="fRole"><button data-r="selection" class="active">Khách chọn ảnh</button><button data-r="delivery">Giao khách (tải ảnh)</button></div>
      <label>Gắn vào hợp đồng</label><select class="select" id="fContract"></select>
      <p class="hint">Bỏ thêm ảnh vào thư mục là app tự đăng lại (app đang chạy).</p>`;
    body.querySelector("#fTitle").value = name;
    let role = "selection";
    const sel = body.querySelector("#fContract");
    const fill = () => {
      const cur = sel.value;
      const opts = [
        ...manualList.map((c) => [((role === "delivery" ? c.hasGallery : c.hasSelection) ? "x:" : "m:") + c.id, c]).filter(([v]) => canExtra || v[0] !== "x"),
        ...treeList.map((c) => [(canExtra && (hasAlb(c) || c.has_album) ? "x:" : "t:") + c.id, c]),
      ].sort((a, b) => String(b[1].event_date || "").localeCompare(String(a[1].event_date || "")));
      sel.innerHTML = `<option value="">— Không gắn hợp đồng —</option>` + opts.map(([v, c]) => `<option value="${esc(v)}">${esc(S.contractLabel(c))}${v[0] === "x" ? " — thêm album" : ""}</option>`).join("");
      sel.value = (cur && opts.find(([v]) => v.slice(2) === cur.slice(2))?.[0]) || "";
    };
    fill();
    body.querySelectorAll("#fRole button").forEach((b) => { b.onclick = () => { role = b.dataset.r; fill(); body.querySelectorAll("#fRole button").forEach((x) => x.classList.toggle("active", x === b)); }; });
    const kindsOf = kindsField(body, "jpg");
    if (!(await S.formModal("Tạo album từ thư mục", body, "Tạo album"))) return;
    const kinds = kindsOf();
    const pick = sel.value;
    const picked = pick ? [...manualList, ...treeList].find((c) => c.id === pick.slice(2)) : null;
    if (picked && pick[0] === "t") {
      // Hợp đồng có cây thư mục: đặt thư mục riêng cho hợp đồng rồi đăng như thường.
      setCustom(picked.id, { ...(cfg.local.custom[picked.id] || {}), [role]: path, kinds });
      await S.allow(path);
      try { await useLocalLink(picked); } catch (e) { return say("Chưa đăng được: " + (e?.message || e)); }
      publishByHand("c:" + picked.id);
      return;
    }
    const title = body.querySelector("#fTitle").value.trim() || name;
    const r = await post("/api/desktop/local/folder-album", { title, role, ...(picked ? { contractId: picked.id, ...(pick[0] === "x" ? { extra: true } : {}) } : {}) });
    if (r.status >= 400) return say("Chưa tạo được album: " + (ADD_ERR[r.j?.error] || r.j?.error || r.status));
    const key = Math.random().toString(36).slice(2, 10);
    cfg.local.folders[key] = { path, title, role, kinds, albumId: r.j.albumId, slug: r.j.slug, sig: "", count: 0, at: 0, ...(picked ? { contract: S.contractLabel(picked) } : {}) };
    saveCfg();
    await S.allow(path);
    publishByHand("f:" + key);
  };

  // ─── Tự đăng lại (vòng nền 60 giây của app) ──────────────────────────────
  // Lỗi giống lần trước của cùng một mục thì không ghi lại vào nhật ký (trước
  // đây mỗi 4 phút ghi lại cả chục dòng "chưa có album").
  const lastMsg = new Map();
  const note = (key, label, msg, kind) => {
    if (msg === SAME || String(msg).startsWith(EMPTY) || lastMsg.get(key) === msg) return;
    lastMsg.set(key, msg);
    log(`Album từ máy studio · ${label}: ${msg}`, kind);
  };
  let lastAuto = 0;
  async function localAuto() {
    if (!cfg.local.secret || localBusy || queue.busy() || (window.toolsBusy && window.toolsBusy()) || Date.now() - lastAuto < 4 * 60 * 1000) return;
    lastAuto = Date.now();
    try {
      if (!localState) await loadLocalState();
      if (!localState?.isMain) return;
      const list = await S.contractsList();
      for (const c of list.slice(0, 60)) {
        if (modeOf(c) !== "local" || paused.has("c:" + c.id)) continue;
        if (queue.busy()) return; // studio vừa bấm đăng tay — để lượt sau
        try { note(c.id, S.contractLabel(c), await publishContract(c, !!cfg.local.unfinished["c:" + c.id])); } // đăng tay dở dang → làm tiếp như bấm tay
        catch (e) { note(c.id, S.contractLabel(c), String(e?.message || e), "warn"); }
      }
      for (const [k, f] of Object.entries(cfg.local.folders || {})) {
        if (queue.busy()) return;
        if (paused.has("f:" + k)) continue;
        try { note("f:" + k, f.title, await publishFolder(k, false)); }
        catch (e) { note("f:" + k, f.title, String(e?.message || e), "warn"); }
      }
    } catch { /* mất mạng — lượt sau */ }
  }
  const prevTick = window.__mstudoTick;
  window.__mstudoTick = () => {
    if (prevTick) prevTick();
    localAuto();
  };

  // Máy chính gửi tình trạng lên web mỗi 5 phút (trang MStudo Desktop › Máy studio;
  // máy im quá lâu → máy chủ báo chủ studio).
  async function reportStatus() {
    if (!cfg.token || !cfg.local.secret) return;
    const st = await invoke("local_status").catch(() => null);
    const dp = cfg.mediaDir || cfg.dir;
    const disk = dp ? await invoke("disk_space", { path: dp }).catch(() => null) : null;
    let queue = 0;
    try { queue = JSON.parse(localStorage.getItem("drvQueues") || "[]").reduce((a, q) => a + ((q && q.items) || []).length, 0); } catch { /* hỏng */ }
    await post("/api/desktop/local/status", {
      version: APP_VERSION, tunnel: st?.connected ? "connected" : st?.running ? "down" : "off",
      served: st?.served || 0, uptimeS: st?.uptime_s || 0, albums: st?.albums || 0,
      syncAt: cfg.lastDriveSync || null, queue, diskFree: disk?.free ?? null, diskTotal: disk?.total ?? null,
    }).catch(() => {});
  }
  setTimeout(reportStatus, 30_000);
  setInterval(reportStatus, 5 * 60_000);

  // Mở app: bật lại máy chủ ảnh + cloudflared nếu máy này là máy chính.
  if (cfg.local.secret && cfg.token) {
    startLocal(false).catch((e) => log("Album từ máy studio: chưa bật được máy chủ ảnh — " + (e?.message || e), "warn"));
    setTimeout(() => loadLocalState().catch(() => {}), 15000);
  }
})();
