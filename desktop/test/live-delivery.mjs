/* Kiểm thử src/lib/live-delivery.ts — hợp đồng ĐÃ giao ảnh thì các màn thôi báo
 * trễ giao (Tổng quan, Bảng công việc, danh sách hợp đồng, email nhắc việc).
 * Nạp code thật với một "Supabase" giả ghi lại điều kiện lọc.
 */
import { readFileSync } from "node:fs";
import { deliveredContractIds } from "../../src/lib/live-delivery.ts";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

function fakeDb(albums, error = null) {
  const log = [];
  return {
    log,
    from() {
      let rows = albums;
      const q = {
        select: () => q,
        in: (c, ids) => (log.push(["in", ids.length]), (rows = rows.filter((r) => ids.includes(r[c]))), q),
        eq: (c, v) => (log.push(["eq", c, v]), (rows = rows.filter((r) => r[c] === v)), q),
        order: () => q,
        range: async (a, b) => (error ? { data: null, error } : { data: rows.slice(a, b + 1), error: null }),
      };
      return q;
    },
  };
}
const album = (id, o = {}) => ({ id, owner_id: "o", status: "published", phase: "delivery", is_gallery: false, ...o });
const hd = (id, o = {}) => ({ id, status: "post_production", delivery_due: "2026-10-01", gallery_album_id: null, selection_album_id: null, ...o });
const ids = async (db, rows, owner = "o") => [...(await deliveredContractIds(db, rows, owner))].sort();

const albums = [album("giao"), album("chon", { phase: "selection" }), album("nhap", { status: "draft" }), album("khac", { owner_id: "x" })];
check("album chọn ảnh đã chuyển sang giao → đã giao", await ids(fakeDb(albums), [hd("1", { selection_album_id: "giao" })]), ["1"]);
check("album giao riêng → đã giao", await ids(fakeDb(albums), [hd("1", { gallery_album_id: "giao", selection_album_id: "chon" })]), ["1"]);
check("còn đang chọn ảnh → chưa giao", await ids(fakeDb(albums), [hd("1", { selection_album_id: "chon" })]), []);
check("album giao chưa xuất bản → chưa giao", await ids(fakeDb(albums), [hd("1", { gallery_album_id: "nhap" })]), []);
check("album của studio khác không tính", await ids(fakeDb(albums), [hd("1", { gallery_album_id: "khac" })]), []);
check("cron (ownerId null) chạy cho mọi studio", await ids(fakeDb(albums), [hd("1", { gallery_album_id: "khac" })], null), ["1"]);
check("đọc lỗi → tập rỗng, không sập", await ids(fakeDb(albums, { message: "x" }), [hd("1", { gallery_album_id: "giao" })]), []);

const quiet = fakeDb(albums);
check("không có gì để hỏi thì không gọi DB", [
  await ids(quiet, [hd("1"), hd("2", { delivery_due: null, gallery_album_id: "giao" }), hd("3", { status: "completed", gallery_album_id: "giao" })]),
  quiet.log.length,
], [[], 0]);

// Màn nào nhắc trễ giao cũng phải đi qua luật này, không tự đoán theo ngày.
for (const f of ["app/dashboard/studio/page.tsx", "app/dashboard/studio/board/page.tsx", "app/api/studio/contracts-list/route.ts", "app/api/cron/reminders/route.ts"])
  check(`${f} dùng deliveredContractIds`, /await dt\.buoc\("albums", deliveredContractIds\(|await deliveredContractIds\(/.test(readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8")), true);

if (fail) process.exit(1);
console.log("\nTất cả đều đạt.");
