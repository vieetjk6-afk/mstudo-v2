/* Kiểm thử ĐỒNG BỘ GOOGLE LỊCH — luật lên lịch + các đường phải tự gọi đồng bộ.
 *
 * Vì sao đáng test: lỗi người dùng báo là "hợp đồng ký xong lịch không tự lên
 * Google, phải vào sửa tay". Nguyên nhân KHÔNG nằm ở logic — nó nằm ở chỗ GỌI:
 * mọi lượt đồng bộ trước đây đều bắt đầu bằng một `fetch` từ trình duyệt đã
 * đăng nhập, mà lúc khách bấm ký ở cổng công khai thì không có trình duyệt nào
 * như thế cả. Kiểu lỗi này `tsc` và `next build` đều xanh.
 *
 * Nên phần 2 của file là một phép quét NGUỒN: bốn đường có thể đổi trạng thái
 * hoặc lịch của hợp đồng mà KHÔNG có phiên đăng nhập của chủ studio đều phải
 * gọi `syncContractCalendar`. Ai gỡ một lời gọi ra là test đỏ.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gcalPlan, gcalEventTimes, GCAL_CONTRACT_STATUSES } from "../../src/lib/gcal-plan.ts";

const SRC = resolve(import.meta.dirname, "../../src");

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

/* ── 1. Luật "hợp đồng nào lên Google Lịch" ──────────────────────────────── */

check("đã duyệt + có ngày → lên lịch", gcalPlan({ status: "approved", event_date: "2026-09-01" }).action, "upsert");
check("đang thực hiện → lên lịch", gcalPlan({ status: "in_progress", event_date: "2026-09-01" }).action, "upsert");
check("đã hoàn thành → vẫn giữ trên lịch", gcalPlan({ status: "completed", event_date: "2026-09-01" }).action, "upsert");

check("bản nháp → chưa lên lịch", gcalPlan({ status: "draft", event_date: "2026-09-01" }).action, "drop");
check("đã gửi mà chưa ký → chưa lên lịch", gcalPlan({ status: "sent", event_date: "2026-09-01" }).action, "drop");
// Huỷ và lùi-về-nháp phải GỠ sự kiện, không phải "bỏ qua": để lại trên Google
// thì thợ vẫn thấy buổi chụp và vẫn tới.
check("đã huỷ → gỡ khỏi lịch", gcalPlan({ status: "cancelled", event_date: "2026-09-01" }).action, "drop");
check("đã duyệt nhưng XOÁ ngày chụp → gỡ khỏi lịch", gcalPlan({ status: "approved", event_date: null }).action, "drop");
check("không ngày, không trạng thái → gỡ", gcalPlan({}).action, "drop");

// Lý do phải đọc được: nó hiện thẳng lên toast của chủ studio.
check(
  "lý do phân biệt được chưa-có-ngày với chưa-ký",
  [gcalPlan({ status: "approved", event_date: null }).reason, gcalPlan({ status: "draft", event_date: "2026-09-01" }).reason],
  ["hợp đồng chưa có ngày chụp", "hợp đồng chưa xác nhận/ký — chỉ lịch đã chốt mới lên Google"],
);

check("đúng bốn trạng thái được lên lịch", [...GCAL_CONTRACT_STATUSES], ["approved", "in_progress", "post_production", "completed"]);

/* ── 1b. Giờ gửi lên Google ─────────────────────────────────────────────── */

// Lịch KHÔNG ghi giờ (phần lớn lịch cũ): ngày kết thúc của Google là loại trừ,
// gửi end = start thì Google báo "time range is empty" và sự kiện không lên.
check("cả ngày → kết thúc là ngày hôm sau", gcalEventTimes("2025-03-10", null), { start: { date: "2025-03-10" }, end: { date: "2025-03-11" } });
check("cả ngày cuối tháng/năm", gcalEventTimes("2025-12-31", ""), { start: { date: "2025-12-31" }, end: { date: "2026-01-01" } });

// Có giờ: gửi giờ treo + timeZone, KHÔNG đổi sang UTC (8h sáng phải là 8h sáng).
check("có giờ → giữ đúng giờ địa phương", gcalEventTimes("2025-03-10", "08:30", 180), {
  start: { dateTime: "2025-03-10T08:30:00", timeZone: "Asia/Ho_Chi_Minh" },
  end: { dateTime: "2025-03-10T11:30:00", timeZone: "Asia/Ho_Chi_Minh" },
});
check("ca tối lăn sang hôm sau", gcalEventTimes("2025-03-10", "23:00", 120).end, { dateTime: "2025-03-11T01:00:00", timeZone: "Asia/Ho_Chi_Minh" });
check("giờ dạng 8:05:00 vẫn đọc được", gcalEventTimes("2025-03-10", "8:05:00", 60).start, { dateTime: "2025-03-10T08:05:00", timeZone: "Asia/Ho_Chi_Minh" });

// Nút "đồng bộ lịch cũ" phải ưu tiên mục CHƯA lên Google, không thì hết giờ là
// lần bấm sau lại kẹt ở những lịch mới nhất — lịch cũ không bao giờ tới lượt.
const syncSrc = readFileSync(resolve(SRC, "lib/gcal-sync.ts"), "utf8");
const reconcile = syncSrc.split("export async function reconcileGCal")[1] ?? "";
check("bù lịch: mục chưa có trên Google đi trước", /missingFirst\(cts\)/.test(reconcile) && /missingFirst\(evs\)/.test(reconcile), true);
check("bù lịch: đọc qua giới hạn 1000 dòng", (reconcile.match(/fetchAllRows</g) ?? []).length, 3);
check("bù lịch: gỡ hợp đồng đã huỷ còn nằm trên Google", /deleteGCalEvent\(/.test(reconcile), true);

// Nhiều đường tạo/duyệt hợp đồng KHÔNG gọi đồng bộ (báo giá → HĐ, đặt lịch,
// đợt chụp…) — đó là lý do "vẫn thiếu lịch". Lưới an toàn phải được gọi ở cả
// ba chỗ: nút bấm tay, lúc mở màn Lịch, và cron hằng đêm.
const backfill = readFileSync(resolve(SRC, "app/api/gcal/backfill/route.ts"), "utf8");
check("nút đồng bộ lịch cũ → reconcileGCal", /reconcileGCal\(/.test(backfill), true);
check("nút đồng bộ dùng Google của CHỦ studio (requireStudio)", /requireStudio\(/.test(backfill) && !/requireUser\(/.test(backfill), true);
check("mở màn Lịch → tự bù lịch thiếu", /reconcileGCal\(/.test(readFileSync(resolve(SRC, "app/dashboard/studio/calendar/ShootTab.tsx"), "utf8")), true);
check("cron đêm → tự bù lịch thiếu", /reconcileGCal\(/.test(readFileSync(resolve(SRC, "app/api/cron/gcal/route.ts"), "utf8")), true);
const vercel = JSON.parse(readFileSync(resolve(SRC, "../vercel.json"), "utf8"));
check("cron gcal có trong vercel.json", vercel.crons.some((c) => c.path === "/api/cron/gcal"), true);

// Sự kiện bị xoá tay trên Google: update lên id cũ phải làm nó hiện lại.
check("sự kiện gửi lên luôn ở trạng thái confirmed", /status:\s*"confirmed"/.test(readFileSync(resolve(SRC, "lib/gcal.ts"), "utf8")), true);

/* ── 2. Mọi đường KHÔNG có phiên đăng nhập đều phải tự đồng bộ ───────────── */

const MUST_SYNC = [
  // Khách bấm ký ở cổng công khai — khoảnh khắc chính xác mà người dùng báo lỗi.
  ["api/c/[token]/route.ts", "khách ký hợp đồng"],
  // Đổi trạng thái từ web (ContractEditor, bảng công việc, danh sách HĐ).
  ["api/studio/contract-status/route.ts", "đổi trạng thái hợp đồng"],
  // App máy tính ghi thẳng qua token thiết bị, không qua trình duyệt web.
  ["api/desktop/mutate/route.ts", "app máy tính sửa hợp đồng"],
];

for (const [rel, what] of MUST_SYNC) {
  const src = readFileSync(resolve(SRC, "app", rel), "utf8");
  check(`${what} → tự đẩy lên Google Lịch`, /syncContractCalendar\s*\(/.test(src), true);
}

// Cron/tự chuyển sang "đang thực hiện" khi tới ngày cũng chạy ngoài trình duyệt.
const advance = readFileSync(resolve(SRC, "lib/contract-status.ts"), "utf8");
check("tự chuyển trạng thái theo ngày → tự đẩy lên Google Lịch", /syncContractCalendar\s*\(/.test(advance), true);

// Hàm dùng chung phải nuốt lỗi: Google hỏng thì việc ký vẫn phải xong.
const sync = readFileSync(resolve(SRC, "lib/gcal-sync.ts"), "utf8");
check("syncContractCalendar có bắt lỗi, không ném ra ngoài", /catch/.test(sync.split("export async function syncContractCalendar")[1] ?? ""), true);

console.log(fail === 0 ? "\nTẤT CẢ ĐỀU ĐÚNG" : `\n${fail} kiểm thử SAI`);
process.exit(fail === 0 ? 0 : 1);
