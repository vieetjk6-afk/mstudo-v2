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
  cfg.local = Object.assign({ secret: "", hostname: "", tunnel: "", published: {} }, cfg.local || {});
  saveCfg();

  window.onPageEnter = (page, first) => {
    if (page === "adobe" && first) renderAdobeSettings();
    if (page === "local") localEnter();
  };

  // ═══ TỐI ƯU ADOBE ══════════════════════════════════════════════════════════
  let adobeInfo = null;
  const isWin = () => !IS_MAC;
  const ACTION_LABEL = { gpu_pref_set: "Đặt card rời", power_high: "Bật Hiệu suất cao", services_manual: "Chuyển sang chạy khi cần", kill_bg: "Tắt ngay" };
  const ACTION_ERR = {
    no_high_perf: "Máy này không có chế độ Hiệu suất cao (máy tiết kiệm điện hiện đại). Có thể chỉnh trong Settings › Power.",
    admin_cancelled: "Đã huỷ hộp thoại quyền quản trị — chưa đổi gì.",
    no_adobe_apps: "Không tìm thấy Lightroom / Photoshop trong C:\\Program Files\\Adobe.",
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
    box.innerHTML = recs.map((r, i) => `<div class="item rec-${r.level}"><div><div class="item-title">${icon[r.level]} ${esc(r.title)} <span class="hint">${esc(r.area)}</span></div><div class="muted">${esc(r.detail)}</div></div>${r.action ? `<button class="btn small${r.level === "warn" ? " primary" : ""}" data-rec="${i}">${ACTION_LABEL[r.action] || "Làm"}</button>` : ""}</div>`).join("");
    box.querySelectorAll("[data-rec]").forEach((b) => { b.onclick = () => runAction(recs[+b.dataset.rec].action); });
  }

  async function runAction(action) {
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
  $("localCancel").onclick = () => invoke("media_cancel").catch(() => {});
  let localState = null; // GET /api/desktop/local
  let localBusy = false;
  const THUMBS_KEY = "localThumbs";
  const loadThumbs = () => { try { return JSON.parse(localStorage.getItem(THUMBS_KEY) || "{}"); } catch { return {}; } };
  const saveThumbs = (m) => { try { localStorage.setItem(THUMBS_KEY, JSON.stringify(m)); } catch { /* đầy */ } };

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
      cfg.local = { secret: "", hostname: "", tunnel: "", published: {} };
      saveCfg();
      log("Album từ máy studio: máy này không còn là máy chính — đã dừng phục vụ ảnh.", "warn");
    }
    return localState;
  }

  /** Bật máy chủ ảnh + cloudflared (cài cloudflared nếu chưa có). */
  async function startLocal(installIfMissing) {
    if (!cfg.local.secret) return false;
    await syncRoots();
    await invoke("local_start", { secret: cfg.local.secret, albums: P.albumRoots(cfg.local.published) });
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
      ? " — bật: ảnh vẫn tải lên Drive như trước; máy tắt thì khách xem ảnh nét trên Drive."
      : " — tắt: ảnh chỉ ở máy này; máy tắt thì khách xem ảnh thu nhỏ (Drive mstudo). Áp dụng cho hợp đồng chưa có thư mục Drive.";
    document.querySelectorAll("#localModeSeg button").forEach((b) => b.classList.toggle("active", b.dataset.mode === (s.linkMode || "drive")));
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
      renderLocalMain();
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
    cfg.local = { secret: "", hostname: "", tunnel: "", published: {} };
    saveCfg();
    await loadLocalState(); renderLocalMain(); renderLocalContracts();
  };
  $("localReload").onclick = () => localEnter(true);

  let contractsCache = [];
  const modeOf = (c) => P.effectiveMode(c.id, localState?.overrides, localState?.settings?.linkMode);
  function renderLocalContracts() {
    const box = $("localContracts");
    if (!contractsCache.length) { box.innerHTML = `<p class="muted">Chưa có hợp đồng đã ký.</p>`; return; }
    const isMain = localState?.isMain && cfg.local.secret;
    box.innerHTML = contractsCache.slice(0, 80).map((c) => {
      const mode = modeOf(c);
      const own = (localState?.overrides || []).find((o) => o.contract_id === c.id);
      const pub = cfg.local.published[c.id];
      const info = pub ? `${pub.albums.map((a) => `${a.role === "delivery" ? "Giao khách" : "Chọn ảnh"}: ${a.matched ?? a.count} ảnh`).join(" · ")} · đăng lúc ${new Date(pub.at).toLocaleString("vi-VN")}` : "Chưa đăng";
      return `<div class="item"><div><div class="item-title">${esc(S.contractLabel(c))}</div><div class="muted">${mode === "local" ? esc(info) : "Link Google Drive"}</div></div>
        <div class="row-gap"><select class="select" data-mode="${esc(c.id)}">
          <option value="" ${!own ? "selected" : ""}>Mặc định (${localState?.settings?.linkMode === "local" ? "máy studio" : "Drive"})</option>
          <option value="drive" ${own?.link_mode === "drive" ? "selected" : ""}>Link Drive</option>
          <option value="local" ${own?.link_mode === "local" ? "selected" : ""}>Link máy studio</option></select>
        ${mode === "local" && isMain ? `<button class="btn small primary" data-pub="${esc(c.id)}">Đăng ảnh</button>` : ""}
        ${pub ? `<button class="btn small" data-open="${esc(c.id)}">Mở album</button>` : ""}</div></div>`;
    }).join("");
    box.querySelectorAll("[data-mode]").forEach((sel) => {
      sel.onchange = async () => {
        await post("/api/desktop/local/settings", { contractId: sel.dataset.mode, contractLinkMode: sel.value || null });
        planCache.delete(sel.dataset.mode);
        await loadLocalState(); renderLocalContracts();
      };
    });
    box.querySelectorAll("[data-pub]").forEach((b) => {
      b.onclick = async () => {
        const c = contractsCache.find((x) => x.id === b.dataset.pub);
        b.disabled = true;
        try { const r = await publishContract(c, true); say(r); } catch (e) { say("Chưa đăng được: " + (e?.message || e)); }
        finally { b.disabled = false; renderLocalContracts(); }
      };
    });
    box.querySelectorAll("[data-open]").forEach((b) => {
      b.onclick = () => {
        const a = cfg.local.published[b.dataset.open]?.albums?.find((x) => x.slug);
        if (a) invoke("open_url", { url: `${cfg.server}/${a.role === "delivery" ? "album" : "a"}/${a.slug}` }).catch(() => {});
      };
    });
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
  }

  /**
   * Đăng ảnh một hợp đồng: quét thư mục album → (tắt đồng bộ Drive) tạo + tải
   * ảnh thu nhỏ lên Drive mstudo → báo máy chủ → bật phục vụ album.
   * Trả câu báo kết quả. `manual` = studio bấm tay (luôn đăng lại).
   */
  async function publishContract(c, manual) {
    if (!cfg.local.secret) throw new Error("Máy này chưa là máy chính.");
    const plan = await getPlan(c.id, planKey(c), manual);
    if (plan.skip) throw new Error(driveSkipReason(plan.skip));
    if (!cfg.mediaDir) throw new Error("Chưa chọn thư mục gốc ảnh/video (trang Đồng bộ & sao lưu).");
    const base = join(cfg.mediaDir, ...(plan.pathSegments || []));
    const thumbMode = plan.driveSync === false;
    const dirs = P.albumDirs(plan.tree, thumbMode);
    const scans = [];
    for (const role of ["selection", "delivery"]) {
      for (const dir of dirs[role]) {
        let files = [];
        try { files = await invoke("media_scan", { path: join(base, ...dir.split("/")), recursive: false, withMeta: false }); } catch { files = []; }
        scans.push({ dir, role, files });
      }
    }
    const files = P.publishFiles(scans, { thumbMode });
    const sig = P.signature(files);
    const prev = cfg.local.published[c.id];
    if (!manual && prev && prev.sig === sig) return "Không có gì mới.";

    // Ảnh thu nhỏ: tạo sẵn cache máy chủ ảnh; thumbMode → tải bản 1280px lên Drive mstudo.
    const thumbs = loadThumbs();
    const known = thumbs[c.id] || {};
    const need = P.thumbsNeeded(files, known);
    if (need.length) {
      localBusy = true;
      try {
        for (let i = 0; i < need.length; i += 50) {
          const part = need.slice(i, i + 50);
          let sessions = part.map(() => "");
          if (thumbMode) {
            const r = await post("/api/desktop/local/upload-sessions", { contractId: c.id, names: part.map((f) => f.name) });
            if (r.status >= 400) throw new Error(r.j?.error === "mstudo_drive_not_connected" ? "Drive của mstudo chưa kết nối — báo quản trị mstudo." : "Không tạo được phiên tải ảnh thu nhỏ: " + (r.j?.error || r.status));
            sessions = r.j.sessions || [];
          }
          const jobs = part.map((f, k) => ({ src: f.path, dst_dir: sessions[k] || "", name: f.name }));
          const res = await S.runTask("local-" + c.id, localUI, `Chuẩn bị ảnh ${Math.min(i + 50, need.length)}/${need.length} · ${S.contractLabel(c)}`, "local_prepare", { jobs: thumbMode ? jobs.filter((j) => j.dst_dir) : jobs });
          for (const r of res) {
            const f = part.find((x) => x.path === r.src);
            if (f && r.status !== "error" && (!thumbMode || r.dest)) known[f.local_id] = { id: thumbMode ? r.dest : "cache", size: f.size, mtime: f.mtime };
          }
          if (res.some((r) => r.error === "cancelled")) throw new Error("Đã dừng.");
        }
      } finally {
        localBusy = false;
        thumbs[c.id] = known; saveThumbs(thumbs);
      }
    }
    const list = files
      .filter((f) => !thumbMode || known[f.local_id]?.id)
      .map((f) => ({ local_id: f.local_id, role: f.role, name: f.name, thumb_id: thumbMode ? known[f.local_id].id : null }));
    const r = await post("/api/desktop/local/publish", { contractId: c.id, files: list });
    if (r.status >= 400) throw new Error(r.j?.error === "not_main_device" ? "Máy này không còn là máy chính." : "Máy chủ từ chối: " + (r.j?.error || r.status));
    cfg.local.published[c.id] = { base, dirs, albums: r.j.albums || [], sig, at: Date.now() };
    saveCfg();
    await syncRoots();
    await invoke("local_start", { secret: cfg.local.secret, albums: P.albumRoots(cfg.local.published) });
    const skipped = files.length - list.length;
    return `Đã đăng ${list.length} ảnh${skipped ? ` (${skipped} ảnh chưa tải được ảnh thu nhỏ, sẽ thử lại)` : ""}: ${(r.j.albums || []).map((a) => `${a.role === "delivery" ? "giao khách" : "chọn ảnh"} ${a.matched}/${a.count}`).join(", ") || "chưa có album"}.`;
  }

  // ─── Tự đăng lại (vòng nền 60 giây của app) ──────────────────────────────
  let lastAuto = 0;
  async function localAuto() {
    if (!cfg.local.secret || localBusy || (window.toolsBusy && window.toolsBusy()) || Date.now() - lastAuto < 4 * 60 * 1000) return;
    lastAuto = Date.now();
    try {
      if (!localState) await loadLocalState();
      if (!localState?.isMain) return;
      const list = await S.contractsList();
      for (const c of list.slice(0, 60)) {
        if (modeOf(c) !== "local") continue;
        try {
          const msg = await publishContract(c, false);
          if (msg !== "Không có gì mới.") log(`Album từ máy studio · ${S.contractLabel(c)}: ${msg}`);
        } catch (e) {
          log(`Album từ máy studio · ${S.contractLabel(c)}: ${e?.message || e}`, "warn");
        }
      }
    } catch { /* mất mạng — lượt sau */ }
  }
  const prevTick = window.__mstudoTick;
  window.__mstudoTick = () => {
    if (prevTick) prevTick();
    localAuto();
  };

  // Mở app: bật lại máy chủ ảnh + cloudflared nếu máy này là máy chính.
  if (cfg.local.secret && cfg.token) {
    startLocal(false).catch((e) => log("Album từ máy studio: chưa bật được máy chủ ảnh — " + (e?.message || e), "warn"));
    setTimeout(() => loadLocalState().catch(() => {}), 15000);
  }
})();
