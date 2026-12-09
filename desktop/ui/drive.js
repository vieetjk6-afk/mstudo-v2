/* MStudo Desktop — trang GOOGLE DRIVE.
 *
 * Nạp SAU app.js, tools.js (window.toolsShared) và drive-core.js (phần tính toán).
 *   - Đồng bộ ổ cứng ↔ Drive: khối đồng bộ cây hợp đồng (logic ở app.js) chuyển
 *     sang trang này.
 *   - Thư mục liên kết: thư mục studio tự chọn trên máy ↔ một thư mục Drive. File
 *     mới / đã sửa tự tải lên trong lượt đồng bộ Drive (app.js gọi
 *     window.drivePairJobs) — máy → Drive, không tự xoá trên Drive. Tuỳ chọn kéo
 *     file mới từ Drive về máy (pullPlan), tải về qua hàng đợi lưu lại.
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
  // + thư mục của việc tải lên / tải về còn dở (lưu qua lần mở app — quyền chọn
  // file bằng hộp thoại chỉ có trong phiên, mở lại app phải khai lại ở đây).
  const QKEY = "drvQueues";
  const loadQueues = () => { try { const v = JSON.parse(localStorage.getItem(QKEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  // Ghi / cập nhật một hàng đợi theo qid; hết file thì bỏ hẳn.
  const saveQueue = (q) => {
    const all = loadQueues().filter((x) => x.qid !== q.qid);
    if (q.items.length) all.push(q);
    try { if (all.length) localStorage.setItem(QKEY, JSON.stringify(all)); else localStorage.removeItem(QKEY); } catch { /* đầy */ }
  };
  const dirOf = (p) => p.slice(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")));
  window.driveRoots = () => {
    const qp = loadQueues().flatMap((q) => (q.kind === "down" ? [q.dest, ...q.items.map((f) => f.dest)] : q.items.map((f) => dirOf(f.path))));
    return [...Object.values(cfg.drivePairs).map((p) => p && p.local), ...new Set(qp)].filter(Boolean);
  };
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
  /**
   * Hàng đợi tải lên / tải về của trang này — LƯU LẠI (localStorage): xong file
   * nào bỏ file đó khỏi hàng. Rớt mạng → giữ file lại, có mạng / 1 phút sau tự
   * chạy tiếp; tắt máy → mở app là chạy tiếp. File lớn nối tiếp từ byte đã gửi
   * / đã nhận (Rust lưu phiên resumable, file tạm .mstudo-part).
   */
  const isNetErr = (m) => /network|error sending request|connection|timed out|dns|tcp|os error 1006|os error 10054|offline/i.test(m || "");
  let retryTimer = null;
  async function runQueue(q, quiet = false) {
    q.qid = q.qid || "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (!q.items.length) { saveQueue(q); return { done: 0, errors: [], left: 0 }; }
    saveQueue(q);
    syncRoots();
    const total = q.items.reduce((a, f) => a + (f.size || 0), 0);
    job.show(q.label);
    const errors = [];
    let done = 0, last = "";
    const prog = q.kind === "down" ? downProg : upProg;
    const failed = await pool([...q.items], q.kind === "down" ? 3 : 4, q.label, total, () => [...prog.values()].reduce((a, b) => a + b, 0), async (f) => {
      const k = q.kind === "down" ? f.id : f.path;
      prog.set(k, 0);
      try {
        if (q.kind === "down") {
          last = await invoke("drive_download", { accessToken: await token(), fileId: f.id, name: f.name, destDir: f.dest || q.dest });
          // Kéo về cho thư mục liên kết: ghi lại để lượt quét sau không tải ngược lên.
          if (f.pair) addAdopt({ pair: f.pair, key: (f.rel ? f.rel + "/" : "") + String(last).split(/[\\/]/).pop(), id: f.id, size: f.size });
        }
        else await invoke("drive_upload", { accessToken: await token(), folderId: f.folderId, filePath: f.path, name: f.name, mime: guessMime(f.name) });
        q.items = q.items.filter((x) => x !== f); done++;
        saveQueue(q);
      } catch (e) {
        const m = e?.message || String(e);
        f.tries = (f.tries || 0) + 1;
        // Lỗi hẳn (file mất, không có quyền…) hoặc thử quá nhiều lần → bỏ khỏi hàng.
        if (!isNetErr(m) || f.tries >= 30) { q.items = q.items.filter((x) => x !== f); errors.push(`${f.name}: ${errMsg(e)}`); }
        saveQueue(q);
        throw e;
      } finally { prog.delete(k); }
    });
    void failed;
    clearTimeout(retryTimer);
    if (q.items.length) {
      // Còn file vì mất mạng → thử lại khi có mạng (hoặc sau 1 phút).
      const again = () => { clearTimeout(retryTimer); window.removeEventListener("online", again); resumeQueue(); };
      window.addEventListener("online", again);
      retryTimer = setTimeout(again, 60_000);
      if (!quiet) log(`Mất mạng: còn ${q.items.length} file chưa ${q.kind === "down" ? "tải về" : "tải lên"} — app tự chạy tiếp khi có mạng.`, "warn");
    }
    return { done, errors, last, left: q.items.length };
  }
  /** Mở app / có mạng lại: chạy tiếp hàng đợi còn dở. */
  async function resumeQueue() {
    const qs = loadQueues();
    if (!qs.length || jobBusy) return;
    jobBusy = true;
    try {
      for (const q of qs) {
        const what = q.kind === "down" ? "tải về" : "tải lên";
        log(`Tiếp tục ${what} ${q.items.length} file còn dở (${q.label}).`);
        const r = await runQueue(q, true);
        if (r.left) break; // vẫn mất mạng — các hàng sau chờ lượt tới
        log(`Đã xong ${what} còn dở${r.errors.length ? ` · ${r.errors.length} file lỗi` : ""}.`, r.errors.length ? "warn" : "ok");
      }
      if (cwd()) reload();
    } catch { /* lượt sau */ } finally { jobBusy = false; job.hide(); }
  }
  async function uploadList(list, label) {
    if (!list.length) return { errors: [], left: 0 };
    return runQueue({ kind: "up", label, items: list.map((f) => ({ path: f.path, name: f.name, size: f.size, folderId: f.folderId })) });
  }
  const waitNote = (left) => (left ? `\n\nMất mạng — còn ${left} file chờ, app tự tải tiếp khi có mạng (kể cả sau khi mở lại máy).` : "");

  async function upFiles() {
    const here = cwd(); if (!here) return;
    const paths = await invoke("pick_files", { title: `Chọn file tải lên “${here.name}”` }).catch(() => []);
    if (!paths?.length) return;
    await exclusive(async () => {
      const r = await uploadFiles(paths, here.id, "Đang tải lên");
      await reload();
      if (r.errors.length || r.left) say(((r.errors.length ? `${r.errors.length} file không tải lên được:\n` + r.errors.slice(0, 8).join("\n") : "") + waitNote(r.left)).trim());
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
  // File vừa kéo từ Drive về (chờ lượt quét sau ghi vào manifest) — lưu qua lần mở app.
  const AKEY = "drvAdopt";
  const loadAdopt = () => { try { const v = JSON.parse(localStorage.getItem(AKEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveAdopt = (v) => { try { if (v.length) localStorage.setItem(AKEY, JSON.stringify(v)); else localStorage.removeItem(AKEY); } catch { /* đầy */ } };
  const addAdopt = (a) => saveAdopt([...loadAdopt().filter((x) => x.id !== a.id), a]);

  /** Cây thư mục Drive từ `rootId` (tối đa 8 tầng, 30.000 mục). */
  async function driveWalk(t, rootId) {
    const tree = [];
    let count = 0;
    const go = async (fid, rel, depth) => {
      const items = await driveAll(t, fid);
      tree.push({ rel, items });
      count += items.length;
      if (depth >= 8 || count > 30000) return;
      for (const it of items) if (it.folder && !D.skipName(it.name) && !/[\\/:*?"<>|]/.test(it.name)) await go(it.id, rel ? rel + "/" + it.name : it.name, depth + 1);
    };
    await go(rootId, "", 0);
    return tree;
  }
  const PULL_EVERY = 10 * 60_000; // kéo từ Drive: dò cây Drive tối đa 10 phút / lần (bấm tay thì ngay)
  let pullTimer = null;
  /** Chạy hàng tải về của thư mục liên kết (lưu lại — rớt mạng / tắt máy tự chạy tiếp). */
  async function runPulls() {
    clearTimeout(pullTimer);
    const qs = loadQueues().filter((q) => q.pull);
    if (!qs.length) return;
    if (jobBusy) { pullTimer = setTimeout(runPulls, 60_000); return; }
    jobBusy = true;
    try {
      for (const q of qs) {
        const n = q.items.length;
        const r = await runQueue(q, true);
        if (n - r.left - r.errors.length) log(`${q.label}: đã tải ${n - r.left - r.errors.length} file về máy${r.errors.length ? ` · ${r.errors.length} lỗi` : ""}.`, r.errors.length ? "warn" : "ok");
        if (r.left) break;
      }
    } catch { /* lượt sau */ } finally { jobBusy = false; job.hide(); }
  }

  async function scanPair(id, pr, t, manual = false) {
    const manPath = join(pr.local, D.MANIFEST);
    let man = { driveId: pr.driveId, folders: {}, uploaded: {} };
    try { man = JSON.parse(await invoke("read_text", { path: manPath })); } catch { /* lần đầu */ }
    // Liên kết lại sang thư mục Drive khác → ID cũ không dùng được nữa.
    if (man.driveId !== pr.driveId) man = { driveId: pr.driveId, folders: {}, uploaded: {} };
    man.folders = man.folders || {}; man.uploaded = man.uploaded || {}; man.pulled = man.pulled || {};
    let tree = await walk(pr.local);
    let dirty = false;
    // File đã kéo về ở lượt trước → ghi manifest (đúng cỡ mới nhận), để không tải ngược lên.
    const ad = loadAdopt(), mine = ad.filter((a) => a.pair === id);
    if (mine.length) {
      const idx = new Map(tree.flatMap((d) => (d.entries || []).filter((e) => !e.is_dir).map((e) => [(d.rel ? d.rel + "/" : "") + e.name, e])));
      for (const a of mine) {
        const e = idx.get(a.key);
        if (e && e.size === a.size) { man.uploaded[a.key] = { size: e.size, mtime: e.mtime_ms, id: a.id }; man.pulled[a.id] = 1; dirty = true; }
      }
      saveAdopt(ad.filter((a) => a.pair !== id));
    }
    // Kéo file mới từ Drive về máy (bật riêng từng thư mục liên kết).
    if (pr.pull && (manual || Date.now() - (pr.pullAt || 0) >= PULL_EVERY)) {
      pr.pullAt = Date.now();
      const queued = loadQueues().flatMap((q) => q.items.map((f) => f.id)).filter(Boolean);
      const pp = D.pullPlan(await driveWalk(t, pr.driveId), tree, man, queued);
      for (const [rel, fid] of Object.entries(pp.map)) { man.folders[rel] = fid; dirty = true; }
      for (const a of pp.adopt) { man.uploaded[a.key] = { size: a.size, mtime: a.mtime, id: a.id }; man.pulled[a.id] = 1; dirty = true; }
      for (const rel of pp.mkdirs) await invoke("create_dir", { path: join(pr.local, ...rel.split("/")) }).catch(() => {});
      if (pp.get.length) {
        saveQueue({ qid: "pull-" + id + "-" + Date.now().toString(36), kind: "down", pull: true, label: `Kéo từ Drive về ${pr.local}`,
          items: pp.get.map((g) => ({ id: g.id, name: g.name, size: g.size, rel: g.rel, pair: id, dest: g.rel ? join(pr.local, ...g.rel.split("/")) : pr.local })) });
        syncRoots();
        clearTimeout(pullTimer);
        pullTimer = setTimeout(runPulls, 1500); // sau lượt tải lên đang chạy
      }
      if (pp.mkdirs.length) tree = await walk(pr.local);
    }
    if (dirty) await invoke("write_file_b64", { path: manPath, contentsB64: textToB64(JSON.stringify(man, null, 2)) }).catch(() => {});
    const plan = D.pairPlan(tree, man, Date.now(), SETTLE_MS, cfg.driveKinds);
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
        const j = await scanPair(id, pr, t, manual);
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
      const plan = D.pairPlan(tree, {}, Date.now(), 0, cfg.driveKinds);
      const folders = {};
      for (const rel of plan.dirs) {
        const parent = D.parentRel(rel);
        folders[rel] = await invoke("drive_mkdir", { accessToken: t, parentId: parent ? folders[parent] : driveId, name: D.baseRel(rel) });
      }
      const list = plan.files.map((f) => ({ path: join(dir, ...(f.rel ? f.rel.split("/") : []), f.name), name: f.name, size: f.size, folderId: f.rel ? folders[f.rel] : driveId }));
      const r = await uploadList(list, "Đang tải thư mục lên");
      await reload();
      const okN = list.length - r.errors.length - r.left;
      say((r.errors.length ? `Đã tải ${okN}/${list.length} file. Lỗi:\n` + r.errors.slice(0, 8).join("\n") : `Đã tải ${okN}/${list.length} file lên “${name}”.`) + waitNote(r.left));
    });
  }

  async function downloadItems(items) {
    const dest = await invoke("pick_folder_grant", { title: "Lưu file tải về vào thư mục…" }).catch(() => null);
    if (!dest) return;
    await exclusive(async () => {
      const list = items.map((it) => ({ id: it.id, name: it.name, size: it.size || 0 }));
      const r = await runQueue({ kind: "down", label: "Đang tải về", dest, items: list });
      const msg = r.left ? `Mất mạng — còn ${r.left} file, app tự tải tiếp khi có mạng (kể cả sau khi mở lại máy).`
        : r.errors.length ? `Lỗi: ${r.errors.join("\n")}`
        : `Đã lưu ${list.length === 1 ? `“${(r.last || "").split(/[\\/]/).pop()}”` : list.length + " file"} vào ${dest}.`;
      const ok = await dialog(msg, { title: "Tải về", ok: "Mở thư mục", cancel: "Đóng" });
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
        const j = await scanPair(id, pr, t, true);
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
        <div class="muted">↔ Drive: ${esc(p.drivePath || "")}${p.lastSync ? ` · đồng bộ lúc ${new Date(p.lastSync).toLocaleString("vi-VN")}` : ""}${p.pending ? ` · còn ${p.pending} file chờ tải` : ""}</div>
        <label class="check inline pair-pull"><input type="checkbox" data-ppull="${id}" ${p.pull ? "checked" : ""}/> Kéo file mới từ Drive về máy</label></div>
      <div class="row-gap"><button class="btn small primary" data-psync="${id}">Đồng bộ ngay</button><button class="btn small" data-popen="${id}">Mở trên máy</button><button class="btn small" data-pdrive="${id}">Xem trên Drive</button><button class="btn small danger" data-pdel="${id}">Bỏ liên kết</button></div></div>`).join("");
    const on = (attr, fn) => box.querySelectorAll(`[data-${attr}]`).forEach((b) => { b.onclick = () => fn(b.dataset[attr], b); });
    on("psync", (id) => syncPairsNow([id]));
    box.querySelectorAll("[data-ppull]").forEach((b) => {
      b.onchange = () => {
        const p = cfg.drivePairs[b.dataset.ppull];
        if (!p) return;
        p.pull = b.checked; p.pullAt = 0; saveCfg();
        if (p.pull) log(`Thư mục liên kết ${p.local}: bật kéo file mới từ Drive về máy (hai chiều).`);
      };
    });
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

  // ─── Loại file tải lên Drive (cây hợp đồng): JPG / RAW / cả hai ──────────────
  cfg.driveKinds = ["jpg", "raw", "both"].includes(cfg.driveKinds) ? cfg.driveKinds : "jpg";
  const KIND_LABEL = { jpg: "chỉ JPG", raw: "chỉ RAW", both: "cả JPG và RAW" };
  function paintKinds() {
    document.querySelectorAll("#driveKinds button, #localKinds button").forEach((b) => b.classList.toggle("active", b.dataset.kind === cfg.driveKinds));
  }
  document.querySelectorAll("#driveKinds button, #localKinds button").forEach((b) => {
    b.onclick = () => {
      if (cfg.driveKinds === b.dataset.kind) return;
      cfg.driveKinds = b.dataset.kind; saveCfg(); paintKinds();
      log(`Đồng bộ Drive: tải lên ${KIND_LABEL[cfg.driveKinds]} (file đã có trên Drive giữ nguyên).`);
    };
  });
  paintKinds();

  // ─── Tốc độ & giờ đồng bộ ──────────────────────────────────────────────────
  cfg.net = Object.assign({ limitOn: false, limitMbps: 20, limitAllDay: false, limitFrom: "08:00", limitTo: "20:00", nightOn: false, bigMb: 100, nightFrom: "22:00", nightTo: "06:00" }, cfg.net || {});
  let netApplied = -1;
  /** Tính chính sách theo giờ hiện tại → báo Rust giới hạn tốc độ (gọi mỗi phút). */
  function applyNet() {
    const pol = D.netPolicy(cfg.net, new Date());
    if (pol.limitBps !== netApplied) {
      netApplied = pol.limitBps;
      invoke("set_upload_limit", { bytesPerSec: pol.limitBps }).catch(() => {});
    }
    const el = $("netNow");
    if (el) el.textContent = [pol.limitBps ? `Đang giới hạn ${cfg.net.limitMbps} Mbps` : "Không giới hạn tốc độ", pol.deferAbove ? `file > ${cfg.net.bigMb} MB chờ tới ${cfg.net.nightFrom}` : ""].filter(Boolean).join(" · ");
    return pol;
  }
  /** app.js · driveSyncRun: file này có phải hoãn tới khung giờ đêm không. */
  window.deferBig = (size) => { const a = D.netPolicy(cfg.net, new Date()).deferAbove; return a > 0 && size > a; };
  function bindNet() {
    const n = cfg.net;
    const fields = { netLimitOn: "limitOn", netLimitMbps: "limitMbps", netLimitAllDay: "limitAllDay", netLimitFrom: "limitFrom", netLimitTo: "limitTo", netNightOn: "nightOn", netBigMb: "bigMb", netNightFrom: "nightFrom", netNightTo: "nightTo" };
    const paint = () => {
      for (const [id, k] of Object.entries(fields)) { const el = $(id); if (el.type === "checkbox") el.checked = !!n[k]; else el.value = n[k]; }
      $("netLimitFrom").disabled = $("netLimitTo").disabled = !n.limitOn || n.limitAllDay;
      $("netLimitMbps").disabled = $("netLimitAllDay").disabled = !n.limitOn;
      $("netBigMb").disabled = $("netNightFrom").disabled = $("netNightTo").disabled = !n.nightOn;
    };
    for (const [id, k] of Object.entries(fields)) {
      $(id).onchange = () => {
        const el = $(id);
        if (el.type === "checkbox") n[k] = el.checked;
        else if (el.type === "number") { const v = Math.round(Number(el.value)); if (v > 0) n[k] = v; }
        else if (D.minutesOf(el.value) != null) n[k] = el.value;
        saveCfg(); paint(); applyNet();
      };
    }
    paint();
  }
  bindNet();
  applyNet();
  setInterval(applyNet, 60_000);

  // ─── Ổ cứng: cảnh báo ổ sắp đầy + dọn ảnh hợp đồng cũ đã có trên Drive ────────
  cfg.disk = Object.assign({ warnOn: true, minGb: 50, months: 6, warnedAt: 0 }, cfg.disk || {});
  async function checkDisk() {
    const dirP = cfg.mediaDir || cfg.dir;
    if (!dirP) { $("diskNow").textContent = ""; return null; }
    let sp;
    try { sp = await invoke("disk_space", { path: dirP }); } catch { return null; }
    if (!sp || !(sp.total > 0)) return null;
    const low = cfg.disk.warnOn && D.lowDisk(sp, cfg.disk.minGb);
    $("diskNow").textContent = `Còn trống ${D.fmtSize(sp.free)} / ${D.fmtSize(sp.total)}`;
    const w = $("diskWarn");
    w.classList.toggle("hidden", !low);
    w.classList.toggle("warn", low);
    if (low) w.textContent = `⚠ Ổ chứa ảnh (${dirP}) chỉ còn ${D.fmtSize(sp.free)}. Ổ đầy thì chép thẻ nhớ, xuất ảnh, đồng bộ Drive sẽ lỗi — dọn bớt ảnh hợp đồng cũ (bên dưới) hoặc chuyển sang ổ lớn hơn.`;
    $("diskBadge").classList.toggle("hidden", !low);
    // Báo bằng hộp thoại tối đa mỗi ngày một lần.
    if (low && Date.now() - (cfg.disk.warnedAt || 0) > 86_400_000) {
      cfg.disk.warnedAt = Date.now(); saveCfg();
      log(`Ổ chứa ảnh sắp đầy: còn ${D.fmtSize(sp.free)} (${dirP}).`, "err");
      say(`Ổ chứa ảnh chỉ còn ${D.fmtSize(sp.free)} trống.\n\nVào trang Google Drive › Ổ cứng để dọn ảnh hợp đồng cũ đã có trên Drive, hoặc chuyển thư mục gốc sang ổ lớn hơn.`, "Ổ cứng sắp đầy");
    }
    return sp;
  }
  function bindDisk() {
    $("diskWarnOn").checked = cfg.disk.warnOn;
    $("diskMinGb").value = cfg.disk.minGb;
    $("cleanMonths").value = cfg.disk.months;
    $("diskWarnOn").onchange = () => { cfg.disk.warnOn = $("diskWarnOn").checked; cfg.disk.warnedAt = 0; saveCfg(); checkDisk(); };
    $("diskMinGb").onchange = () => { const v = Math.round(Number($("diskMinGb").value)); if (v > 0) { cfg.disk.minGb = v; cfg.disk.warnedAt = 0; saveCfg(); } checkDisk(); };
    $("cleanMonths").onchange = () => { const v = Math.round(Number($("cleanMonths").value)); if (v > 0) { cfg.disk.months = v; saveCfg(); } cleanPlan = null; $("cleanRun").disabled = true; };
  }
  bindDisk();
  setTimeout(checkDisk, 15_000);
  setInterval(checkDisk, 10 * 60_000);

  let cleanPlan = null; // [{ c, label, files: [{ path, size }], bytes, kept, keptBytes }]
  async function driveAll(t, folderId) {
    const all = [];
    let page = null;
    do {
      const r = await invoke("drive_list", { accessToken: t, folderId, page });
      all.push(...r.items);
      page = r.next;
    } while (page);
    return all;
  }
  async function scanClean() {
    const out = $("cleanResult");
    const show = (html) => { out.innerHTML = html; out.classList.remove("hidden"); };
    cleanPlan = null; $("cleanRun").disabled = true;
    if (!cfg.mediaDir) return show(`<div class="warn">Chưa chọn thư mục gốc ảnh/video.</div>`);
    $("cleanScan").disabled = true;
    try {
      const t = await token();
      const list = D.cleanCandidates(await S.contractsList(), Date.now(), cfg.disk.months);
      if (!list.length) return show(`<div class="ok">Không có hợp đồng hoàn thành quá ${cfg.disk.months} tháng.</div>`);
      const plan = [], skipped = [];
      for (const [i, c] of list.entries()) {
        const label = S.contractLabel(c);
        show(`<div class="muted">Đang kiểm tra ${i + 1}/${list.length}: ${esc(label)}…</div>`);
        let p;
        try { p = await getPlan(c.id, planKey(c), false); } catch (e) { skipped.push([label, "không lấy được cây thư mục"]); continue; }
        if (p.skip) { skipped.push([label, "chưa có thư mục"]); continue; }
        if (p.driveSync === false) { skipped.push([label, "không đồng bộ Drive (ảnh chỉ ở máy)"]); continue; }
        const pub = cfg.local && cfg.local.secret && cfg.local.published && cfg.local.published[c.id];
        if (pub && (pub.albums || []).length && p.linkMode === "local") { skipped.push([label, "album đang lấy ảnh từ máy"]); continue; }
        const base = join(cfg.mediaDir, ...(p.pathSegments || [p.folderName]));
        let man = { uploaded: {} };
        try { man = JSON.parse(await invoke("read_text", { path: join(base, D.MANIFEST) })); } catch { /* không có manifest */ }
        const files = []; let kept = 0, keptBytes = 0;
        for (const node of p.tree || []) {
          if (node.excluded || !node.id) continue; // Raw, Video gốc… không có trên Drive → giữ
          const dir = join(base, node.path);
          let entries = [];
          try { entries = await invoke("list_dir", { path: dir }); } catch { continue; }
          if (!entries.some((e) => !e.is_dir)) continue;
          let items;
          try { items = await driveAll(t, node.id); } catch (e) { kept += entries.length; skipped.push([label, "không đọc được Drive: " + errMsg(e)]); continue; }
          const v = D.verifyOnDrive(entries, items, man.uploaded || {}, node.path);
          for (const f of v.ok) files.push({ path: join(dir, f.name), size: f.size });
          kept += v.keep.length; keptBytes += v.keep.reduce((a, f) => a + f.size, 0);
        }
        if (files.length) plan.push({ c, label, files, bytes: files.reduce((a, f) => a + f.size, 0), kept, keptBytes });
      }
      const total = plan.reduce((a, x) => a + x.bytes, 0);
      cleanPlan = plan.length ? plan : null;
      $("cleanRun").disabled = !cleanPlan;
      show((plan.length
        ? `<div class="ok">Có thể giải phóng <b>${D.fmtSize(total)}</b> — ${plan.reduce((a, x) => a + x.files.length, 0)} file ở ${plan.length} hợp đồng (đã có trên Drive):</div><ul class="clean-list">${plan.map((x) => `<li>${esc(x.label)}: ${x.files.length} file, ${D.fmtSize(x.bytes)}${x.kept ? ` <span class="muted">· giữ ${x.kept} file chưa có trên Drive${x.keptBytes ? ` (${D.fmtSize(x.keptBytes)})` : ""}</span>` : ""}</li>`).join("")}</ul>`
        : `<div class="ok">Không có file nào vừa cũ vừa đã có trên Drive để dọn.</div>`)
        + (skipped.length ? `<div class="muted" style="margin-top:8px">Bỏ qua: ${skipped.slice(0, 15).map(([l, r]) => `${esc(l)} (${esc(r)})`).join("; ")}${skipped.length > 15 ? ` … và ${skipped.length - 15} hợp đồng khác` : ""}</div>` : ""));
    } catch (e) {
      show(`<div class="err">${esc(errMsg(e))}</div>`);
    } finally { $("cleanScan").disabled = false; }
  }
  async function runClean() {
    if (!cleanPlan) return;
    const n = cleanPlan.reduce((a, x) => a + x.files.length, 0);
    const bytes = cleanPlan.reduce((a, x) => a + x.bytes, 0);
    const typed = await askName(`Xoá VĨNH VIỄN ${n} file (${D.fmtSize(bytes)}) trên máy ở ${cleanPlan.length} hợp đồng? Bản trên Google Drive vẫn giữ. Gõ XOA để xác nhận.`, "", "Xoá trên máy");
    if (!typed || !/^x[oó]a$/i.test(typed.normalize("NFC").trim())) return typed ? say("Chưa xoá — cần gõ đúng chữ XOA.", "Dọn ổ cứng") : undefined;
    $("cleanRun").disabled = $("cleanScan").disabled = true;
    let done = 0, freed = 0, fail = 0;
    try {
      for (const x of cleanPlan) {
        for (const f of x.files) {
          try { await invoke("delete_file", { path: f.path }); freed += f.size; } catch { fail++; }
          if (++done % 25 === 0) $("cleanResult").innerHTML = `<div class="muted">Đang xoá ${done}/${n}…</div>`;
        }
        log(`Dọn ổ cứng: ${x.label} — xoá ${x.files.length} file (${D.fmtSize(x.bytes)}) đã có trên Drive.`);
      }
    } finally {
      cleanPlan = null;
      $("cleanScan").disabled = false;
      $("cleanResult").innerHTML = `<div class="${fail ? "warn" : "ok"}">✓ Đã giải phóng ${D.fmtSize(freed)}${fail ? ` · ${fail} file không xoá được (đang mở trong phần mềm khác?)` : ""}.</div>`;
      checkDisk();
    }
  }
  $("cleanScan").onclick = scanClean;
  $("cleanRun").onclick = runClean;

  // ─── Vào trang ─────────────────────────────────────────────────────────────
  async function enter() {
    renderPairs();
    // Gói Photographer Plus: không có Drive của studio.
    const conn = await refreshDriveConn();
    st.locked = !!conn?.planLocked;
    $("drivePlanLock").classList.toggle("hidden", !st.locked);
    for (const id of ["drivePairsCard", "driveFilesCard", "driveNetCard", "cleanBox"]) $(id).classList.toggle("hidden", st.locked);
    checkDisk();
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
  // Việc tải lên / tải về còn dở từ lần trước (tắt máy, mất mạng) → chạy tiếp.
  if (loadQueues().length) setTimeout(() => { if (cfg.token) resumeQueue(); }, 20_000);
})();
