/* Kiểm thử hạn giao ảnh (src/lib/delivery-due.ts) và khâu album (album-stage.ts).
 * Sai ở đây là sai âm thầm: album đã giao vẫn báo trễ, hoặc trễ thật mà im. */
import { dueInfo } from "../../src/lib/delivery-due.ts";
import { albumStage } from "../../src/lib/album-stage.ts";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};
const T = "2026-10-20";
const due = (delivery_due, o = {}) => dueInfo({ delivery_due, status: "post_production", ...o }, T);

check("trễ 5 ngày", due("2026-10-15"), { days: -5, tone: "red", label: "Trễ giao 5 ngày" });
check("đúng hôm nay", due(T)?.label, "Giao hôm nay");
check("còn 7 ngày → nhắc", due("2026-10-27")?.tone, "amber");
check("còn 8 ngày → chỉ ghi hạn", due("2026-10-28"), { days: 8, tone: "gray", label: "Hạn giao 28/10" });
check("qua năm", due("2027-01-01")?.days, 73);
check("chưa đặt hạn", due(null), null);
check("ngày hỏng", due("20/10/2026"), null);
check("đã giao → không nhắc", due("2026-10-01", { delivered: true }), null);
for (const status of ["draft", "completed", "cancelled"]) check(`${status} → không nhắc`, due("2026-10-01", { status }), null);

const A = (o) => albumStage({ status: "published", phase: "selection", photoCount: 10, ...o });
check("chờ khách", A({}), "waiting");
check("khách đã chốt", A({ selection_done_at: "2026-10-01" }), "done");
check("đã giao thắng mốc đã chốt", A({ phase: "delivery", selection_done_at: "2026-10-01" }), "delivery");
check("album đời đầu (phase null, is_gallery)", A({ phase: null, is_gallery: true }), "delivery");
check("rỗng", A({ photoCount: 0 }), "empty");
check("rỗng mà còn mốc chốt", A({ photoCount: 0, selection_done_at: "2026-10-01" }), "empty");
check("nháp", A({ status: "draft" }), "draft");

console.log(fail ? `\n${fail} lỗi` : "\nTất cả đạt");
process.exit(fail ? 1 : 0);
