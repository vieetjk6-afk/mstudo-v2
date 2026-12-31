/* Bỏ / bật lại mật khẩu SĐT khi hợp đồng hoàn thành.
 *  1. portalAccess — chỉ mở không cần SĐT khi hợp đồng HOÀN THÀNH và studio đã bật.
 *  2. setContractOpen — album của hợp đồng bỏ mật khẩu rồi lấy lại đúng mật khẩu cũ.
 * Chạy: npm run test:bo-mat-khau-hop-dong */
import { registerHooks } from "node:module";

let fail = 0;
const ok = (name, cond, note = "") => {
  if (!cond) fail++;
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `\n    ${note}`}`);
};

/** Database giả: đủ select / update / eq / in / is / maybeSingle / order. */
let tables = {};
let missing = false;
const db = {
  from(t) {
    const f = [];
    let patch = null, cols = "";
    const run = () => {
      if (missing && t === "studio_contracts" && (/portal_open/.test(cols) || (patch && Object.keys(patch).some((k) => k.startsWith("portal_open")))))
        return { data: null, error: { code: "42703", message: "column portal_open does not exist" } };
      const rows = (tables[t] ?? []).filter((r) => f.every((g) => g(r)));
      if (patch) rows.forEach((r) => Object.assign(r, patch));
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: (c) => ((cols = c), q), update: (p) => ((patch = p), q), order: () => q,
      eq: (c, v) => (f.push((r) => r[c] === v), q),
      in: (c, v) => (f.push((r) => v.includes(r[c])), q),
      is: (c, v) => (f.push((r) => (r[c] ?? null) === v), q),
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (a, b) => Promise.resolve(run()).then(a, b),
    };
    return q;
  },
};
globalThis.__admin = { rpc: async () => ({ data: 1, error: null }), from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
const STUBS = {
  "server-only": "export {};",
  "next/server": "export const NextResponse = { json: (b, i) => ({ body: b, status: i?.status ?? 200 }) };",
  "@/lib/supabase/admin": "export const createAdminClient = () => globalThis.__admin;",
  "@/lib/studio-drive": "export const insertContractAlbum = null;",
  "@/lib/contract-kind": "export const contractKind = null, kindHasPhotoWork = null;",
};
registerHooks({
  resolve: (s, c, n) => (STUBS[s] ? { url: `data:text/javascript,${encodeURIComponent(STUBS[s])}`, shortCircuit: true } : n(s, c)),
});
const { portalAccess } = await import("../../src/lib/portal-key-server.ts");
const { setContractOpen } = await import("../../src/lib/contract-open.ts");
const { withoutPhoneHint, PHONE_HINT, KEYLESS_ACTIONS } = await import("../../src/lib/portal-key.ts");

const PHONE = "0901234567";
const reset = (c = {}) => {
  tables = {
    studio_contracts: [{ id: "hd", owner_id: "st", client_phone: PHONE, status: "completed", portal_open: false, gallery_album_id: "a1", selection_album_id: "a2", ...c }],
    contract_albums: [{ contract_id: "hd", album_id: "a3", label: "Lễ" }],
    albums: [
      { id: "a1", owner_id: "st", password_hash: "h1" }, { id: "a2", owner_id: "st", password_hash: null },
      { id: "a3", owner_id: "st", password_hash: "h3" }, { id: "x", owner_id: "st", password_hash: "hx" },
    ],
  };
};
const go = async (v) => { const r = await portalAccess(db, tables.studio_contracts[0], v); return r.denied ? r.denied.status : r.keyless ? "mở" : "đủ"; };
const hash = () => tables.albums.map((a) => a.password_hash).join();

reset();
ok("mặc định: không SĐT → chặn", (await go("")) === 401);
ok("mặc định: đúng SĐT → xem đủ", (await go(PHONE)) === "đủ");
reset({ portal_open: true });
ok("đã bỏ mật khẩu: vào thẳng", (await go("")) === "mở");
ok("đã bỏ mật khẩu, gõ đúng SĐT → vẫn được xem đủ", (await go(PHONE)) === "đủ");
ok("đã bỏ mật khẩu, gõ sai → chỉ như người có link", (await go("0999999999")) === "mở");
for (const status of ["draft", "sent", "in_progress", "cancelled"]) {
  reset({ portal_open: true, status });
  ok(`hợp đồng ${status} → vẫn đòi SĐT dù cột đang bật`, (await go("")) === 401);
}
reset({ portal_open: true });
missing = true;
ok("chưa chạy migration → khoá như cũ", (await go("")) === 401);
ok("chưa chạy migration → công tắc báo cần cập nhật, album giữ nguyên",
  (await setContractOpen(db, tables.studio_contracts[0], true)).error === "not_migrated" && hash() === "h1,,h3,hx", hash());
missing = false;

const c = () => ({ ...tables.studio_contracts[0] });
reset();
await setContractOpen(db, c(), true);
ok("bỏ: album của hợp đồng hết mật khẩu, album khác giữ nguyên", hash() === ",,,hx", hash());
await setContractOpen(db, c(), true);
await setContractOpen(db, c(), false);
ok("bật lại (kể cả bấm bỏ hai lần): đúng mật khẩu cũ", hash() === "h1,,h3,hx" && (await go("")) === 401, hash());
await setContractOpen(db, c(), true);
tables.albums[0].password_hash = "moi";
await setContractOpen(db, c(), false);
ok("album studio đã đặt mật khẩu mới → giữ mật khẩu mới", hash() === "moi,,h3,hx", hash());

ok("lời nhắn hết nhắc mật khẩu", withoutPhoneHint(`tại: https://a.b/c ${PHONE_HINT}. Cảm ơn`) === "tại: https://a.b/c. Cảm ơn");
ok("ký / sửa vẫn phải nhập SĐT", !["sign", "sign_addendum", "brief", "choose_quote", "set_messenger"].some((a) => KEYLESS_ACTIONS.includes(a)));

console.log(fail ? `\n${fail} kiểm tra hỏng` : "\nTất cả kiểm tra đều qua");
process.exit(fail ? 1 : 0);
