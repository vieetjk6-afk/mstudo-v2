/* MStudo Desktop — trang GOOGLE DRIVE.
 *
 * Nạp SAU app.js, tools.js (window.toolsShared) và drive-core.js (phần tính toán).
 *   - Đồng bộ ổ cứng ↔ Drive: khối đồng bộ cây hợp đồng (logic ở app.js) chuyển
 *     sang trang này.
 *   - Thư mục liên kết: thư mục studio tự chọn trên máy ↔ một thư mục Drive. File
 *     mới / đã sửa tự tải lên trong lượt đồng bộ Drive (app.js gọi
 *     window.drivePairJobs) — một chiều máy → Drive, không tự xoá trên Drive.
 *   - Tệp trên Drive: duyệt từ thư mục gốc MStudo, tạo thư mục, tải file / thư
 *     mục lên, tải về, đổi tên, cắt–dán, xoá (vào thùng rác Drive).
 *
 * Quyền Drive là drive.file: chỉ thấy những gì mstudo tạo / tải lên.
 */
(() => {
  const D = window.DriveCore;
  const S = window.toolsShared;
  const esc = S.esc;

  cfg.drivePairs = cfg.drivePairs || {}; // id → { local, driveId, drivePath, at, count }
  // Thư mục liên kết phải nằm trong danh sách thư mục Rust được phép đọc/ghi.
  window.driveRoots = () => Object.values(cfg.drivePairs).map((p) => p && p.local).filter(Boolean);
  syncRoots();

  const st = { root: null, trail: [], items: [], clip: null, loading: false, locked: false };
  const cwd = () => st.trail[st.trail.length - 1] || null;
  const ICON = { folder: "📁", image: "🖼", video: "🎞", pdf: "📕", sheet: "📗", doc: "📘", file: "📄" };

  // ─── Token + thư mục gốc ───────────────────────────────────────────────────
  async function token() {
    const t = await getDriveToken(true);
    if (!t) throw new Error("Chưa kết nối Google Drive của studio — bấm “Kết nối Google Drive” ở khối phía trên.");
    return t;
  }
  async function rootId() {
    if (st.root) return st.root;
    const r = await httpGet(cfg.server + "/api/desktop/drive/token?root=1", cfg.token);
    if (r.status === 409) throw new Error("Chưa kết nối Google Drive của studio — bấm “Kết nối Google Drive” ở khối phía trên.");
    if (r.status >= 400) throw new Error("Máy chủ mstudo lỗi (" + r.status + ").");
    const j = safeJson(r.body_b64);
    if (!j.rootId) throw new Error("Không tạo được thư mục gốc MStudo trên Drive.");
    if (j.access_token) driveTok = { v: j.access_token, exp: j.expiry || Date.now() + 50 * 60 * 1000, none: 0 };
    st.root = j.rootId;
    return st.root;
  }

  const links = () => D.linkMap([...planCache.values()], cfg.mediaDir, cfg.drivePairs, join);
  const errMsg = (e) => {
    const m = e?.message || String(e);
    if (/drive 404/.test(m)) return "Không thấy trên Drive (đã bị xoá, hoặc không do mstudo tạo).";
    if (/drive 403/.test(m)) return "Drive từ chối (" + m.replace(/^drive 403:?\s*/, "") + ").";
    if (/drive 401/.test(m)) { driveTok = { v: null, exp: 0, none: 0 }; return "Phiên Drive hết hạn — thử lại."; }
    return m;
  };

  // ─── Hộp nhập tên ──────────────────────────────────────────────────────────
  function askName(title, value, okText) {
    return new Promise((resolve) => {
      const ov = document.createElement("div");
      ov.className = "dmodal-overlay msgbox";
      ov.innerHTML = `<div class="dmodal"><div class="dmodal-head"><div class="dmodal-title">${esc(title)}</div></div><div class="dmodal-body"><input type="text" maxlength="200" spellcheck="false" /></div><div class="msgbox-actions"><button class="btn" data-x="0">Huỷ</button><button class="btn primary" data-x="1">${esc(okText)}</button></div></div>`;
      const inp = ov.querySelector("input");
      inp.value = value || "";
      document.body.appendChild(ov);
      const close = (v) => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
      const done = () => { const v = inp.value.trim(); close(v || null); };
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); close(null); }
        else if (e.key === "Enter") { e.preventDefault(); done(); }
      };
      document.addEventListener("keydown", onKey, true);
      ov.querySelector('[data-x="0"]').onclick = () => close(null);
      ov.querySelector('[data-x="1"]').onclick = done;
      ov.onclick = (e) => { if (e.target === ov) close(null); };
      inp.focus();
      const dot = inp.value.lastIndexOf(".");
      inp.setSelectionRange(0, dot > 0 ? dot : inp.value.length);
    });
  }

  // ─── Tiến trình việc đang chạy (tải lên / tải về) ──────────────────────────
  const job = {
    show(title) { $("drvJob").classList.remove("hidden"); this.set(title, 0, ""); },
    set(title, pct, meta) {
      $("drvJobTitle").textContent = title;
      $("drvJobPct").textContent = Math.round(pct) + "%";
      $("drvJobFill").style.width = Math.min(100, pct) + "%";
      $("drvJobMeta").textContent = meta || "";
    },
    hide() { $("drvJob").classList.add("hidden"); },
  };
  let jobBusy = false;
  async function exclusive(fn) {
    if (jobBusy) { say("Đang có việc tải lên / tải về — chờ xong rồi làm tiếp."); return; }
    jobBusy = true;
    try { await fn(); } catch (e) { say(errMsg(e)); } finally { jobBusy = false; job.hide(); }
  }

  // Tiến trình từng file (Rust phát theo khối 8MB / mỗi 250ms).
  const upProg = new Map(); // path → byte đã tải
  const downProg = new Map(); // id → byte đã tải
  if (window.__TAURI__ && window.__TAURI__.event) {
    window.__TAURI__.event.listen("drive-progress", (ev) => {
      const p = ev.payload || {};
      if (p.path && upProg.has(p.path)) upProg.set(p.path, p.uploaded || 0);
    }).catch(() => {});
    window.__TAURI__.event.listen("drive-download", (ev) => {
      const p = ev.payload || {};
      if (p.id && downProg.has(p.id)) downProg.set(p.id, p.got || 0);
    }).catch(() => {});
  }

  /** Chạy danh sách việc với N luồng; cập nhật thanh tiến trình theo byte. */
  async function pool(list, conc, label, totalBytes, doneBytes, work) {
    let idx = 0, done = 0, failed = 0, finished = 0;
    const t0 = Date.now();
    const paint = () => {
      const sent = finished + doneBytes();
      const pct = totalBytes ? (sent / totalBytes) * 100 : (done / Math.max(1, list.length)) * 100;
      const sec = (Date.now() - t0) / 1000;
      const speed = sec > 1 ? sent / sec : 0;
      job.set(`${label} ${done}/${list.length}`, pct, [speed ? D.fmtSize(speed) + "/s" : "", failed ? failed + " lỗi" : ""].filter(Boolean).join(" · "));
    };
    const timer = setInterval(paint, 400);
    const errors = [];
    try {
      await Promise.all(Array.from({ length: Math.min(conc, list.length) }, async () => {
        while (idx < list.length) {
          const it = list[idx++];
          try { await work(it); } catch (e) { failed++; errors.push(`${it.name}: ${errMsg(e)}`); }
          done++; finished += it.size || 0; paint();
        }
      }));
    } finally { clearInterval(timer); }
    return errors;
  }

  // ─── Duyệt thư mục ─────────────────────────────────────────────────────────
  async function open(folder) {
    if (st.loading) return;
    st.loading = true;
    $("drvList").innerHTML = `<p class="muted">Đang tải…</p>`;
    try {
      const t = await token();
      const items = [];
      let next = null, pages = 0;
      do {
        const r = await invoke("drive_list", { accessToken: t, folderId: folder.id, page: next });
        items.push(...r.items);
        next = r.next;
      } while (next && ++pages < 20);
      const at = st.trail.findIndex((x) => x.id === folder.id);
      st.trail = at >= 0 ? st.trail.slice(0, at + 1) : [...st.trail, folder];
      st.items = items;
      render();
    } catch (e) {
      $("drvList").innerHTML = `<p class="err">${esc(errMsg(e))}</p>`;
    } finally { st.loading = false; }
  }
  const reload = () => cwd() && open(cwd());

  function render() {
    const lm = links();
    $("drvCrumbs").innerHTML = st.trail.map((f, i) => `${i ? `<span class="sep">›</span>` : ""}<button class="crumb" data-crumb="${i}">${esc(f.name)}</button>`).join("");
    $("drvCrumbs").querySelectorAll("[data-crumb]").forEach((b) => { b.onclick = () => open(st.trail[+b.dataset.crumb]); });
    const here = cwd();
    const localHere = here && lm.get(here.id);
    const pairHere = here && Object.entries(cfg.drivePairs).find(([, p]) => p.driveId === here.id);
    $("drvLinked").innerHTML = localHere
      ? `↔ Liên kết với <code class="folder-path inline">${esc(localHere)}</code> <button class="btn small" id="drvOpenLocal">Mở trên máy</button>`
      : "Thư mục này chưa liên kết với máy.";
    const ol = $("drvOpenLocal");
    if (ol) ol.onclick = () => invoke("open_folder", { path: localHere }).catch(() => say("Không mở được thư mục trên máy (có thể chưa được tạo)."));
    $("drvLink").classList.toggle("hidden", !!localHere || !here);
    $("drvLink").textContent = pairHere ? "Đã liên kết" : "↔ Liên kết thư mục trên máy";
    $("drvPaste").classList.toggle("hidden", !st.clip || st.clip.from === here?.id);
    if (st.clip) $("drvPaste").textContent = `Dán “${st.clip.name}” vào đây`;

    if (!st.items.length) { $("drvList").innerHTML = `<p class="muted">Thư mục trống.</p>`; return; }
    $("drvList").innerHTML = st.items.map((it, i) => {
      const k = D.kindOf(it);
      const linked = it.folder && lm.get(it.id);
      const ico = it.thumb && (k === "image" || k === "video")
        ? `<img class="drv-thumb" src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
        : `<span class="drv-ico">${ICON[k]}</span>`;
      const date = it.modified ? new Date(it.modified).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "";
      return `<div class="drv-row${st.clip?.id === it.id ? " cut" : ""}" data-i="${i}">
        ${ico}
        <div class="drv-name">${it.folder ? `<button class="link" data-open="${i}">${esc(it.name)}</button>` : esc(it.name)}${linked ? ` <span class="drv-tag" title="${esc(linked)}">↔ máy</span>` : ""}</div>
        <div class="drv-meta">${esc(it.folder ? "" : D.fmtSize(it.size))}</div>
        <div class="drv-meta drv-date">${esc(date)}</div>
        <div class="drv-acts">
          ${it.link ? `<button class="icon-btn" title="Xem trên Google Drive" data-web="${i}">↗</button>` : ""}
          ${it.folder ? "" : `<button class="icon-btn" title="Tải về máy" data-down="${i}">⤓</button>`}
          <button class="icon-btn" title="Đổi tên" data-ren="${i}">✎</button>
          <button class="icon-btn" title="Cắt (rồi mở thư mục khác, bấm Dán)" data-cut="${i}">✂</button>
          <button class="icon-btn danger" title="Xoá (vào thùng rác Drive)" data-del="${i}">🗑</button>
        </div>
      </div>`;
    }).join("");
    const on = (attr, fn) => $("drvList").querySelectorAll(`[data-${attr}]`).forEach((b) => { b.onclick = () => fn(st.items[+b.dataset[attr]]); });
    on("open", (it) => open({ id: it.id, name: it.name }));
    on("web", (it) => invoke("open_url", { url: it.link }).catch(() => {}));
    on("down", (it) => downloadItems([it]));
    on("ren", renameItem);
    on("cut", (it) => { st.clip = { id: it.id, name: it.name, from: cwd().id }; render(); });
    on("del", deleteItem);
    $("drvList").querySelectorAll(".drv-thumb").forEach((img) => { img.onerror = () => { img.replaceWith(Object.assign(document.createElement("span"), { className: "drv-ico", textContent: "🖼" })); }; });
  }

  // ─── Thao tác ──────────────────────────────────────────────────────────────
  async function mkdirHere() {
    const here = cwd(); if (!here) return;
    const name = await askName("Thư mục mới", "Thư mục mới", "Tạo");
    if (!name) return;
    try { await invoke("drive_mkdir", { accessToken: await token(), parentId: here.id, name }); await reload(); }
    catch (e) { say("Không tạo được thư mục: " + errMsg(e)); }
  }

  async function renameItem(it) {
    const name = await askName("Đổi tên", it.name, "Đổi tên");
    if (!name || name === it.name) return;
    try { await invoke("drive_rename", { accessToken: await token(), fileId: it.id, name }); await reload(); }
    catch (e) { say("Không đổi được tên: " + errMsg(e)); }
  }

  async function deleteItem(it) {
    const linked = it.folder && links().get(it.id);
    const warn = linked ? `\n\nThư mục này đang liên kết với “${linked}” trên máy — ảnh trên máy KHÔNG bị xoá, nhưng lượt đồng bộ sau có thể tải lại lên.` : "";
    if (!(await dialog(`Xoá “${it.name}”${it.folder ? " và mọi thứ bên trong" : ""}? Mục này vào thùng rác Google Drive (khôi phục được trong 30 ngày).${warn}`, { title: "Xoá trên Drive", ok: "Xoá", cancel: "Thôi" }))) return;
    try { await invoke("drive_trash", { accessToken: await token(), fileId: it.id }); await reload(); }
    catch (e) { say("Không xoá được: " + errMsg(e)); }
  }

  async function pasteHere() {
    const here = cwd(); const c = st.clip;
    if (!here || !c) return;
    if (st.trail.some((f) => f.id === c.id)) { say("Không chuyển được thư mục vào chính nó."); return; }
    try { await invoke("drive_move", { accessToken: await token(), fileId: c.id, fromId: c.from, toId: here.id }); st.clip = null; await reload(); }
    catch (e) { say("Không chuyển được: " + errMsg(e)); }
  }

  /** Tải file (đường dẫn đã chọn qua hộp thoại) lên thư mục Drive `folderId`. */
  async function uploadFiles(paths, folderId, label) {
    const list = [];
    for (const p of paths) {
      const name = p.split(/[\\/]/).pop();
      if (D.skipName(name)) continue;
      const dir = p.slice(0, p.length - name.length);
      let size = 0;
      try { size = (await invoke("list_dir", { path: dir })).find((e) => e.name === name)?.size || 0; } catch { /* không đọc được cỡ */ }
      list.push({ path: p, name, size, folderId });
    }
    return uploadList(list, label);
  }
  async function uploadList(list, label) {
    if (!list.length) return [];
    const total = list.reduce((a, f) => a + f.size, 0);
    job.show(label);
    const errors = await pool(list, 4, label, total, () => [...upProg.values()].reduce((a, b) => a + b, 0), async (f) => {
      upProg.set(f.path, 0);
      try { await invoke("drive_upload", { accessToken: await token(), folderId: f.folderId, filePath: f.path, name: f.name, mime: guessMime(f.name) }); }
      finally { upProg.delete(f.path); }
    });
    return errors;
  }

  async function upFiles() {
    const here = cwd(); if (!here) return;
    const paths = await invoke("pick_files", { title: `Chọn file tải lên “${here.name}”` }).catch(() => []);
    if (!paths?.length) return;
    await exclusive(async () => {
      const errors = await uploadFiles(paths, here.id, "Đang tải lên");
      await reload();
      if (errors.length) say(`${errors.length} file chưa tải lên được:\n` + errors.slice(0, 8).join("\n"));
    });
  }

  /** Duyệt cây thư mục trên máy (tối đa 8 tầng, 30.000 file). */
  async function walk(base) {
    const tree = [];
    let count = 0;
    const go = async (rel, depth) => {
      let entries = [];
      try { entries = await invoke("list_dir", { path: rel ? join(base, ...rel.split("/")) : base }); } catch { entries = []; }
      tree.push({ rel, entries });
      count += entries.length;
      if (depth >= 8 || count > 30000) return;
      for (const d of D.subDirs(entries)) await go(rel ? rel + "/" + d : d, depth + 1);
    };
    await go("", 0);
    return tree;
  }

  /**
   * Quét một thư mục liên kết → việc đồng bộ dạng app.js/driveSyncRun dùng được
   * (cùng thanh tiến trình, thử lại, ghi manifest, bỏ bản cũ khi file đổi).
   */
  async function scanPair(id, pr, t) {
    const manPath = join(pr.local, D.MANIFEST);
    let man = { driveId: pr.driveId, folders: {}, uploaded: {} };
    try { man = JSON.parse(await invoke("read_text", { path: manPath })); } catch { /* lần đầu */ }
    // Liên kết lại sang thư mục Drive khác → ID cũ không dùng được nữa.
    if (man.driveId !== pr.driveId) man = { driveId: pr.driveId, folders: {}, uploaded: {} };
    man.folders = man.folders || {}; man.uploaded = man.uploaded || {};
    const tree = await walk(pr.local);
    const plan = D.pairPlan(tree, man, Date.now(), SETTLE_MS);
    for (const rel of plan.dirs) {
      const parent = D.parentRel(rel);
      const pid = parent ? man.folders[parent] : pr.driveId;
      if (!pid) continue;
      man.folders[rel] = await invoke("drive_mkdir", { accessToken: t, parentId: pid, name: D.baseRel(rel) });
    }
    if (plan.dirs.length) await invoke("write_file_b64", { path: manPath, contentsB64: textToB64(JSON.stringify(man, null, 2)) }).catch(() => {});
    pr.folders = man.folders;
    const pending = plan.files
      .filter((f) => !f.rel || man.folders[f.rel])
      .map((f) => ({ node: { id: f.rel ? man.folders[f.rel] : pr.driveId, role: null }, key: f.key, name: f.name, size: f.size, mtime: f.mtime, path: join(pr.local, ...(f.rel ? f.rel.split("/") : []), f.name) }));
    return { c: { id: "pair:" + id, code: pr.local }, base: pr.local, manPath, man, pending, pairId: id };
  }

  /** app.js (runDriveSync) gọi mỗi lượt đồng bộ Drive: việc của mọi thư mục liên kết. */
  window.drivePairJobs = async (manual) => {
    const pairs = Object.entries(cfg.drivePairs);
    if (!pairs.length) return [];
    const t = await getDriveToken(manual).catch(() => null);
    if (!t) return [];
    const jobs = [];
    for (const [id, pr] of pairs) {
      try {
        const j = await scanPair(id, pr, t);
        jobs.push(j);
        pr.lastScan = Date.now(); pr.pending = j.pending.length;
      } catch (e) {
        if (manual) log(`Thư mục liên kết ${pr.local}: ${errMsg(e)}`, "err");
      }
    }
    saveCfg();
    renderPairs();
    return jobs;
  };

  async function upDir() {
    const here = cwd(); if (!here) return;
    const dir = await invoke("pick_folder_grant", { title: `Chọn thư mục tải lên “${here.name}”` }).catch(() => null);
    if (!dir) return;
    const name = dir.split(/[\\/]/).filter(Boolean).pop() || "Thư mục";
    const keep = await dialog(`Tải “${name}” (cả thư mục con) lên “${here.name}”.\n\nGiữ liên kết thì sau này file mới / đã sửa trong thư mục này tự tải lên Drive.`, { title: "Tải thư mục lên", options: ["Tải lên và giữ liên kết", "Chỉ tải lên một lần"] });
    if (keep < 0) return;
    await exclusive(async () => {
      const t = await token();
      job.show("Đang chuẩn bị…");
      const driveId = await invoke("drive_mkdir", { accessToken: t, parentId: here.id, name });
      if (keep === 0) {
        const id = "p" + Date.now().toString(36);
        cfg.drivePairs[id] = { local: dir, driveId, drivePath: [...st.trail.map((f) => f.name), name].join(" › "), at: Date.now() };
        saveCfg(); syncRoots(); renderPairs();
        await reload();
        // Tải lên bằng lõi đồng bộ (thanh tiến trình ở khối "Đồng bộ ổ cứng ↔ Drive").
        await syncPairsNow([id]);
        return;
      }
      // Một lần: dựng thư mục con rồi tải hết, không ghi manifest vào thư mục của studio.
      const tree = await walk(dir);
      const plan = D.pairPlan(tree, {}, Date.now(), 0);
      const folders = {};
      for (const rel of plan.dirs) {
        const parent = D.parentRel(rel);
        folders[rel] = await invoke("drive_mkdir", { accessToken: t, parentId: parent ? folders[parent] : driveId, name: D.baseRel(rel) });
      }
      const list = plan.files.map((f) => ({ path: join(dir, ...(f.rel ? f.rel.split("/") : []), f.name), name: f.name, size: f.size, folderId: f.rel ? folders[f.rel] : driveId }));
      const errors = await uploadList(list, "Đang tải thư mục lên");
      await reload();
      say(errors.length ? `Đã tải ${list.length - errors.length}/${list.length} file. Lỗi:\n` + errors.slice(0, 8).join("\n") : `Đã tải ${list.length} file lên “${name}”.`);
    });
  }

  async function downloadItems(items) {
    const dest = await invoke("pick_folder_grant", { title: "Lưu file tải về vào thư mục…" }).catch(() => null);
    if (!dest) return;
    await exclusive(async () => {
      const list = items.map((it) => ({ ...it }));
      const total = list.reduce((a, f) => a + (f.size || 0), 0);
      job.show("Đang tải về");
      let last = "";
      const errors = await pool(list, 3, "Đang tải về", total, () => [...downProg.values()].reduce((a, b) => a + b, 0), async (it) => {
        downProg.set(it.id, 0);
        try { last = await invoke("drive_download", { accessToken: await token(), fileId: it.id, name: it.name, destDir: dest }); }
        finally { downProg.delete(it.id); }
      });
      const ok = await dialog(errors.length ? `Lỗi: ${errors.join("\n")}` : `Đã lưu ${list.length === 1 ? `“${last.split(/[\\/]/).pop()}”` : list.length + " file"} vào ${dest}.`, { title: "Tải về", ok: "Mở thư mục", cancel: "Đóng" });
      if (ok) invoke("open_folder", { path: dest }).catch(() => {});
    });
  }

  async function linkHere() {
    const here = cwd(); if (!here) return;
    if (Object.values(cfg.drivePairs).some((p) => p.driveId === here.id)) return;
    const dir = await invoke("pick_folder_grant", { title: `Chọn thư mục trên máy liên kết với “${here.name}”` }).catch(() => null);
    if (!dir) return;
    if (Object.values(cfg.drivePairs).some((p) => p.local === dir)) { say("Thư mục này đã liên kết với một thư mục Drive khác."); return; }
    if (cfg.mediaDir && (dir + SEP).toLowerCase().startsWith((cfg.mediaDir + SEP).toLowerCase())) {
      if (!(await dialog("Thư mục này nằm trong thư mục gốc hợp đồng — ảnh hợp đồng đã tự đồng bộ theo cây hợp đồng. Vẫn liên kết?", { ok: "Vẫn liên kết", cancel: "Thôi" }))) return;
    }
    const id = "p" + Date.now().toString(36);
    cfg.drivePairs[id] = { local: dir, driveId: here.id, drivePath: st.trail.map((f) => f.name).join(" › "), at: Date.now() };
    saveCfg(); syncRoots(); render(); renderPairs();
    syncPairsNow([id]);
  }

  /** Đồng bộ ngay các thư mục liên kết (dùng lõi đồng bộ Drive của app.js). */
  async function syncPairsNow(ids) {
    if (busy("drive")) { say("Đang có lượt đồng bộ Drive — liên kết sẽ được đồng bộ ở lượt kế tiếp."); return; }
    busyOn("drive");
    try {
      const t = await token();
      const jobs = [];
      for (const id of ids) {
        const pr = cfg.drivePairs[id];
        if (!pr) continue;
        const j = await scanPair(id, pr, t);
        pr.lastScan = Date.now(); jobs.push(j);
      }
      const n = await driveSyncRun([], true, jobs);
      for (const id of ids) if (cfg.drivePairs[id]) { cfg.drivePairs[id].lastSync = Date.now(); cfg.drivePairs[id].pending = 0; }
      saveCfg();
      log(n ? `Thư mục liên kết: đã tải ${n} file lên Drive.` : "Thư mục liên kết: không có file mới.");
      if (cwd()) reload();
    } catch (e) {
      say("Không đồng bộ được thư mục liên kết: " + errMsg(e));
    } finally {
      busyOff("drive");
      renderPairs();
    }
  }

  function renderPairs() {
    const box = $("drivePairs");
    if (!box) return;
    const list = Object.entries(cfg.drivePairs);
    if (!list.length) { box.innerHTML = `<p class="muted">Chưa liên kết thư mục nào.</p>`; return; }
    box.innerHTML = list.map(([id, p]) => `<div class="item"><div>
        <div class="item-title">${esc(p.local)}</div>
        <div class="muted">↔ Drive: ${esc(p.drivePath || "")}${p.lastSync ? ` · đồng bộ lúc ${new Date(p.lastSync).toLocaleString("vi-VN")}` : ""}${p.pending ? ` · còn ${p.pending} file chờ tải` : ""}</div></div>
      <div class="row-gap"><button class="btn small primary" data-psync="${id}">Đồng bộ ngay</button><button class="btn small" data-popen="${id}">Mở trên máy</button><button class="btn small" data-pdrive="${id}">Xem trên Drive</button><button class="btn small danger" data-pdel="${id}">Bỏ liên kết</button></div></div>`).join("");
    const on = (attr, fn) => box.querySelectorAll(`[data-${attr}]`).forEach((b) => { b.onclick = () => fn(b.dataset[attr], b); });
    on("psync", (id) => syncPairsNow([id]));
    on("popen", (id) => invoke("open_folder", { path: cfg.drivePairs[id].local }).catch(() => say("Không mở được thư mục.")));
    on("pdrive", async (id) => {
      const p = cfg.drivePairs[id];
      try {
        const t = await token();
        const m = await invoke("drive_meta", { accessToken: t, fileId: p.driveId });
        // Dựng lại đường dẫn từ gốc MStudo (tối đa 12 tầng).
        const r = await rootId();
        const chain = [{ id: m.id, name: m.name }];
        let par = m.parents[0];
        for (let i = 0; par && par !== r && i < 12; i++) {
          const pm = await invoke("drive_meta", { accessToken: t, fileId: par });
          chain.unshift({ id: pm.id, name: pm.name });
          par = pm.parents[0];
        }
        st.trail = [{ id: r, name: st.trail[0]?.name || "MStudo" }, ...chain.filter((x) => x.id !== r)];
        st.trail.pop();
        await open({ id: m.id, name: m.name });
        $("driveFilesCard").scrollIntoView({ behavior: "smooth" });
      } catch (e) { say(errMsg(e)); }
    });
    on("pdel", async (id) => {
      const p = cfg.drivePairs[id];
      if (!(await dialog(`Bỏ liên kết “${p.local}”? File đã tải lên Drive vẫn giữ nguyên; app thôi tự tải file mới của thư mục này.`, { ok: "Bỏ liên kết", cancel: "Thôi" }))) return;
      delete cfg.drivePairs[id];
      saveCfg(); syncRoots(); renderPairs(); if (cwd()) render();
    });
  }

  // ─── Vào trang ─────────────────────────────────────────────────────────────
  async function enter() {
    renderPairs();
    // Gói Photographer Plus: không có Drive của studio.
    const conn = await refreshDriveConn();
    st.locked = !!conn?.planLocked;
    $("drivePlanLock").classList.toggle("hidden", !st.locked);
    for (const id of ["drivePairsCard", "driveFilesCard"]) $(id).classList.toggle("hidden", st.locked);
    if (st.locked) return;
    if (!conn?.connected) { $("drvList").innerHTML = `<p class="muted">Kết nối Google Drive của studio (khối phía trên) để xem tệp.</p>`; return; }
    if (cwd()) { render(); return; }
    try {
      const r = await rootId();
      const t = await token();
      const m = await invoke("drive_meta", { accessToken: t, fileId: r }).catch(() => ({ name: "MStudo" }));
      st.trail = [];
      await open({ id: r, name: m.name || "MStudo" });
    } catch (e) { $("drvList").innerHTML = `<p class="err">${esc(errMsg(e))}</p>`; }
  }

  $("drvRefresh").onclick = () => (cwd() ? reload() : enter());
  $("drvMkdir").onclick = mkdirHere;
  $("drvUpFiles").onclick = upFiles;
  $("drvUpDir").onclick = upDir;
  $("drvPaste").onclick = pasteHere;
  $("drvLink").onclick = linkHere;

  const prevEnter = window.onPageEnter;
  window.onPageEnter = (page, first) => {
    if (prevEnter) prevEnter(page, first);
    if (page === "drive") enter();
  };
  renderPairs();
})();
