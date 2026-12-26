/* Kiểm thử ảnh từ máy của Thiết kế album trên Drive mstudo (src/lib/album-photos.ts).
 * Phần đáng sợ nhất là XOÁ: Drive này còn giữ logo, ảnh thiệp, bản sao lưu.
 * Chạy: npm run test:album-photos */
import { registerHooks } from "node:module";
let fail = 0;
const ok = (name, cond, note = "") => { if (!cond) fail++; console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${note}`}`); };

const W = (globalThis.__W = { files: new Map(), designs: [], dbError: null, quota: {}, connected: true, deleted: [] });
W.drive = {
  about: { get: async () => ({ data: { storageQuota: W.quota } }) },
  permissions: { create: async () => ({}) },
  files: {
    create: async () => ({ data: { id: "folder" } }),
    delete: async ({ fileId }) => { if (!W.files.delete(fileId)) throw new Error("404"); W.deleted.push(fileId); },
    list: async ({ q }) => {
      if (q.includes("mimeType =")) return { data: { files: [{ id: "folder" }] } };
      const owner = q.match(/mstudoAlbum' and value='([^']+)'/)?.[1];
      const all = [...W.files].map(([id, f]) => ({ id, ...f }));
      return { data: { files: all.filter((f) => (owner ? f.appProperties?.mstudoAlbum === owner : f.parent === "folder")) } };
    },
  },
};
W.db = { from: () => {
  let owner = null;
  const q = { select: () => q, order: () => q, eq: (_c, v) => { owner = v; return q; }, range: (a, b) => { q.r = [a, b + 1]; return q; },
    then: (res) => res(W.dbError ? { data: null, error: { message: W.dbError } } : { data: W.designs.filter((d) => !owner || d.owner === owner).slice(...q.r), error: null }) };
  return q;
} };
const FAKE = {
  "server-only": "export {}",
  "@/lib/supabase/admin": "export const createAdminClient = () => globalThis.__W.db",
  "@/lib/mstudo-drive": "export const adminDriveUploadCtx = async () => globalThis.__W.connected ? { drive: globalThis.__W.drive, folderId: 'root', accessToken: 't' } : null",
};
registerHooks({ resolve: (s, c, n) => (FAKE[s] ? { url: `data:text/javascript,${encodeURIComponent(FAKE[s])}`, shortCircuit: true } : n(s, c)) });
const { albumUploadSessions, cleanupAlbumPhotos, deleteAlbumPhotos, photoIdsOf } = await import("../../src/lib/album-photos.ts");

const old = new Date(Date.now() - 5 * 86_400_000).toISOString(), now = new Date().toISOString();
const id = (s) => s.padEnd(12, "0");
const put = (s, owner, createdTime = old) => W.files.set(id(s), { createdTime, parent: "folder", ...(owner ? { appProperties: { mstudoAlbum: owner } } : {}) });
const reset = () => { W.files.clear(); W.deleted = []; W.designs = []; W.dbError = null; };

ok("chỉ nhận id Drive hợp lệ", photoIdsOf([{ d: id("a") }, { d: "x' or 1" }, {}, null, { d: 5 }]).join() === id("a") && photoIdsOf("x").length === 0);

reset(); put("mine", "A"); put("shared", "A"); put("theirs", "B"); put("logo", null);
W.designs = [{ owner: "A", local: [{ d: id("shared") }] }];
await deleteAlbumPhotos("A", ["mine", "shared", "theirs", "logo"].map(id));
ok("xoá album: chỉ mất ảnh của đúng studio, ảnh album khác còn dùng được giữ", W.deleted.join() === id("mine"), W.deleted.join());

reset(); put("mine", "A"); W.dbError = "down";
await deleteAlbumPhotos("A", [id("mine")]).catch(() => {});
ok("xoá album: không đọc được danh sách album thì không xoá gì", W.deleted.length === 0);

reset(); put("orphan", "A"); put("used", "A"); put("fresh", "A", now); put("logo", null);
W.designs = [...Array.from({ length: 700 }, () => ({ owner: "B", local: null })), { owner: "A", local: [{ d: id("used") }] }];
let r = await cleanupAlbumPhotos(1000);
ok("cron: dọn ảnh mồ côi cũ, giữ ảnh đang dùng / mới tải / không có dấu", r.ok && W.deleted.join() === id("orphan"), W.deleted.join());
put("orphan", "A"); W.deleted = []; W.dbError = "down";
r = await cleanupAlbumPhotos(1000);
ok("cron: database lỗi thì báo lỗi và không xoá gì", !r.ok && W.deleted.length === 0);

const calls = []; globalThis.fetch = async (u, i) => { calls.push(i); return { ok: true, headers: new Headers({ location: "https://up/1" }) }; };
const f = [{ name: "a.jpg", type: "image/jpeg", size: 10e6 }];
W.quota = { limit: String(15e9), usage: String(14.5e9) };
ok("Drive gần đầy thì ngừng nhận ảnh", (await albumUploadSessions("A", f, "https://x")).error === "drive_full" && !calls.length);
W.quota = { usage: "5" };
const up = await albumUploadSessions("A", f, "https://x");
ok("mở phiên: đóng dấu chủ studio và mở CORS cho trang gọi", up.sessions[0] === "https://up/1" && JSON.parse(calls[0].body).appProperties.mstudoAlbum === "A" && calls[0].headers.Origin === "https://x");
W.connected = false;
ok("chưa nối Drive thì báo rõ", (await albumUploadSessions("A", f, "https://x")).error === "drive_not_connected");

console.log(fail ? `\n${fail} lỗi` : "\nTất cả đạt");
process.exit(fail ? 1 : 0);
