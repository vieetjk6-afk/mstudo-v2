/* Hai hàng rào của đợt rà soát bảo mật 12/2026:
 *
 *  1. portalGate — cổng SĐT / mã số trang khách: đếm lượt SAI theo hợp đồng, xem
 *     trần TRƯỚC khi so khớp. Trước đây ba route ba thùng đếm riêng, và một route
 *     chỉ đếm sau khi so nên chạm trần rồi mà đoán đúng vẫn lộ ra.
 *  2. trashOwnedThumbs — xoá ảnh thu nhỏ trên Drive mstudo (chứa file của MỌI
 *     studio): chỉ xoá file nằm trong thư mục của chính studio gọi.
 *
 * Chạy: npm run test:bao-mat-cong-khach
 */
import { registerHooks } from "node:module";

let fail = 0;
const ok = (name, cond, note = "") => {
  if (!cond) fail++;
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `\n    ${note}`}`);
};

const hits = new Map();
let dbLoi = false;
const admin = {
  rpc: async (_fn, { p_key }) => {
    const n = (hits.get(p_key)?.hits ?? 0) + 1;
    hits.set(p_key, { hits: n, window_start: hits.get(p_key)?.window_start ?? new Date().toISOString() });
    return { data: n, error: null };
  },
  from: () => ({ select: () => ({ eq: (_c, k) => ({ maybeSingle: async () => (dbLoi ? { data: null, error: { code: "57014" } } : { data: hits.get(k) ?? null, error: null }) }) }) }),
};
globalThis.__admin = admin;
const STUBS = {
  "server-only": "export {};",
  "next/server": "export const NextResponse = { json: (b, i) => ({ body: b, status: i?.status ?? 200 }) };",
  "@/lib/supabase/admin": "export const createAdminClient = () => globalThis.__admin;",
};
registerHooks({
  resolve(s, c, next) {
    return s in STUBS ? { url: `data:text/javascript,${encodeURIComponent(STUBS[s])}`, shortCircuit: true } : next(s, c);
  },
});
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const { portalGate } = await import("../../src/lib/portal-key-server.ts");
const { trashOwnedThumbs } = await import("../../src/lib/thumb-owner.ts");

// ── 1. Cổng khách ───────────────────────────────────────────────────────────
const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { client_passcode: "482913" }, error: null }) }) }) }) };
const hd = (id) => ({ id, client_phone: "0901 234 567" });
const go = async (c, v) => (await portalGate(db, c, v))?.status ?? 200;

ok("đúng SĐT → qua", (await go(hd("a"), "0901234567")) === 200);
ok("đúng mã số → qua", (await go(hd("a"), "482913")) === 200);
ok("sai → 401", (await go(hd("a"), "0900000000")) === 401);
for (let i = 0; i < 100; i++) await go(hd("b"), "0901234567");
ok("khách gõ đúng 100 lần không bị tính lượt nào", (await go(hd("b"), "0901234567")) === 200);
for (let i = 0; i < 100; i++) await go(hd("c"), "");
ok("ô trống không tính là đoán sai", (await go(hd("c"), "0901234567")) === 200);
const st = [];
for (let i = 0; i < 31; i++) st.push(await go(hd("d"), String(100000 + i)));
ok("30 lượt sai đầu trả 401, lượt 31 bị chặn 429", st.slice(0, 30).every((x) => x === 401) && st[30] === 429, st.join());
ok("chạm trần rồi thì đoán ĐÚNG cũng không lộ ra", (await go(hd("d"), "482913")) === 429);
ok("hợp đồng khác không bị vạ lây", (await go(hd("e"), "482913")) === 200);
for (const v of hits.values()) v.window_start = new Date(Date.now() - 16 * 60_000).toISOString();
ok("hết 15 phút thì mở lại", (await go(hd("d"), "482913")) === 200);
dbLoi = true;
ok("không đo được → chặn, không mở toang", (await go(hd("a"), "482913")) === 429);
dbLoi = false;

// ── 2. Xoá ảnh thu nhỏ ──────────────────────────────────────────────────────
const folders = { A: ["fA", "fA2"], B: ["fB"] };
const tdb = {
  from: (t) => ({
    select: (col) => ({
      eq: (_c, owner) => ({ order: () => ({ range: async () => ({ data: t === "local_thumb_folders" ? folders[owner].map((f) => ({ [col]: f })) : [] }) }) }),
    }),
  }),
};
const cha = { a1: ["fA"], a2: ["mucA"], mucA: ["fA2"], b1: ["fB"], b2: ["mucB"], mucB: ["fB"], sao: ["goc"], goc: [], chung: ["fA", "fB"], khongcha: undefined };
const xoa = [];
const drive = {
  files: {
    get: async ({ fileId }) => {
      if (!(fileId in cha)) throw new Error("404");
      return { data: { parents: cha[fileId] } };
    },
    delete: async ({ fileId }) => void xoa.push(fileId),
  },
};
await trashOwnedThumbs(tdb, drive, "A", ["a1", "b1", "a2", "b2", "sao", "chung", "khongcha", "mat"]);
ok("xoá đúng ảnh của studio mình (kể cả trong thư mục con của mục)", xoa.includes("a1") && xoa.includes("a2"), xoa.join());
ok("KHÔNG xoá ảnh của studio khác, bản sao lưu, hay file không rõ chủ", xoa.length === 2, xoa.join());

console.log(fail ? `\n${fail} kiểm tra hỏng` : "\nTất cả kiểm tra đều qua");
process.exit(fail ? 1 : 0);
