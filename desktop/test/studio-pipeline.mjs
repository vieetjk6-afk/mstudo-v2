/* Kiểm thử khối "Tiến độ công việc" ở Tổng quan (src/lib/studio-pipeline.ts).
 * Bẫy chính: số trên mỗi khâu phải BẰNG số hợp đồng thấy sau khi bấm vào khâu,
 * nên test đi qua đúng link của khâu rồi lọc lại bằng contract-filter. */
import { buildPipeline, monthRange } from "../../src/lib/studio-pipeline.ts";
import { contractListPreset, datePresetOf, datePresetRange, filterContracts } from "../../src/lib/contract-filter.ts";

let fail = 0;
const check = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) fail++;
  console.log(`${a === b ? "✓" : "✗"} ${name}${a === b ? "" : `\n    nhận: ${a}\n    cần : ${b}`}`);
};

const T = "2026-10-24";
let n = 0;
const c = (status, event_date, extra = {}) => ({
  id: `c${++n}`, title: `HĐ ${n}`, code: null, client_name: null, client_phone: null,
  event_date, event_time: null, delivery_due: null, status, crewCount: 0, ...extra,
});
const list = [
  c("draft", "2026-10-25"),
  c("sent", "2026-10-20"), c("sent", null), c("sent", "2026-10-30"), c("sent", "2026-10-26"),
  c("approved", "2026-10-26", { event_time: "15:00" }), c("approved", "2026-10-26", { event_time: "07:30" }), c("approved", "2026-10-26"),
  c("in_progress", T),
  c("post_production", "2026-10-01", { delivery_due: null }), c("post_production", "2026-10-02", { delivery_due: "2026-10-28" }),
  c("post_production", "2026-10-03", { delivery_due: "2026-10-21" }),
  c("completed", "2026-10-01"), c("completed", "2026-10-31"), c("completed", "2026-09-30"), c("completed", "2026-11-01"), c("completed", null),
  c("cancelled", T),
];
const p = buildPipeline(list, T, 9);
const ids = (k) => p.find((s) => s.key === k).rows.map((r) => r.id);

check("đủ 5 khâu theo thứ tự quy trình", p.map((s) => s.key), ["sent", "approved", "in_progress", "post_production", "completed"]);
check("số đếm từng khâu (nháp, huỷ không tính)", p.map((s) => s.count), [4, 3, 1, 3, 2]);
check("chờ duyệt: sắp tới → đã qua → chưa có ngày", ids("sent"), ["c5", "c4", "c2", "c3"]);
check("cùng ngày xếp theo giờ, thiếu giờ xuống cuối", ids("approved"), ["c7", "c6", "c8"]);
check("hậu kỳ: trễ hạn giao lên đầu, chưa đặt hạn xuống cuối", ids("post_production"), ["c12", "c11", "c10"]);
check("chỉ mang perStage thẻ nhưng đếm đủ", ((s) => [s.rows.length, s.count])(buildPipeline(list, T, 2)[0]), [2, 4]);

const VIEW_STATUS = { sent: "sent", post: "post_production", completed: "completed" };
for (const s of p) {
  const f = contractListPreset(Object.fromEntries(new URL(s.href, "http://x").searchParams));
  const want = f.status ?? VIEW_STATUS[f.view];
  check(`bấm khâu ${s.key} thấy đúng ${s.count} hợp đồng`, filterContracts(list, f).filter((x) => x.status === want).length, s.count);
}

check("tháng 2 năm nhuận", monthRange("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
check("tuần: Chủ nhật thuộc tuần bắt đầu thứ Hai trước đó", datePresetRange("week", "2026-10-25"), { from: "2026-10-19", to: "2026-10-25" });
check("tuần: thứ Hai là ngày đầu", datePresetRange("week", "2026-10-19"), { from: "2026-10-19", to: "2026-10-25" });
check("tháng sau qua năm mới", datePresetRange("next_month", "2026-12-31"), { from: "2027-01-01", to: "2027-01-31" });
check("đã qua không gồm hôm nay", datePresetRange("past", "2026-11-01"), { from: "", to: "2026-10-31" });
check("nhận ra lựa chọn nhanh", datePresetOf("2026-10-01", "2026-10-31", T), "month");
check("khoảng tự chọn", datePresetOf("2026-10-02", "", T), "custom");
check("không lọc", datePresetOf("", "", T), "");
check("query lạ bị bỏ qua", contractListPreset({ view: "x", status: ["sent"], from: "hôm nay" }), {});

if (fail) { console.error(`\n${fail} bài hỏng`); process.exit(1); }
console.log("\nĐạt hết.");
