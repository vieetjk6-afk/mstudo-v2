/* ═══════════════════════════════════════════════════════════════════════════
   LUẬT "hợp đồng này có được lên Google Lịch không" — thuần logic, KHÔNG phụ
   thuộc googleapis hay Supabase, để kiểm thử được bằng `node` (xem
   desktop/test/gcal-sync.mjs) và để MỌI luồng đồng bộ cùng đọc một luật.

   Tách khỏi lib/gcal.ts vì file đó nhập `googleapis`: nhập nó vào một test chạy
   thẳng bằng node là kéo theo cả cây phụ thuộc chỉ để hỏi một câu so sánh chuỗi.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Hợp đồng ở trạng thái nào thì được lên lịch Google. */
export const GCAL_CONTRACT_STATUSES = ["approved", "in_progress", "post_production", "completed"] as const;

export type GCalPlan =
  /** Tạo mới hoặc cập nhật sự kiện. */
  | { action: "upsert" }
  /** Gỡ sự kiện cũ (nếu có) và xoá id đã lưu — kèm lý do đọc được cho người dùng. */
  | { action: "drop"; reason: string };

/**
 * Quyết định phải làm gì với sự kiện Google Lịch của một hợp đồng.
 *
 * Hai nhánh "drop" quan trọng ngang nhánh "upsert": hợp đồng bị lùi về nháp, bị
 * huỷ, hay bị xoá ngày chụp mà vẫn còn trên lịch Google là kiểu sai nguy hiểm
 * hơn cả không đồng bộ — thợ vẫn thấy buổi chụp và vẫn tới.
 */
export function gcalPlan(ct: { status?: string | null; event_date?: string | null }): GCalPlan {
  if (!ct.event_date) return { action: "drop", reason: "hợp đồng chưa có ngày chụp" };
  if (!(GCAL_CONTRACT_STATUSES as readonly string[]).includes(ct.status ?? "")) {
    return { action: "drop", reason: "hợp đồng chưa xác nhận/ký — chỉ lịch đã chốt mới lên Google" };
  }
  return { action: "upsert" };
}

/**
 * Giờ bắt đầu/kết thúc gửi lên Google Lịch cho một ngày (+ giờ nếu có).
 *
 * Hai lỗi cũ làm lịch "không lên":
 *  • Sự kiện CẢ NGÀY gửi `end.date` = `start.date`. Ngày kết thúc của Google là
 *    LOẠI TRỪ, nên khoảng đó rỗng và Google trả 400 "The specified time range is
 *    empty" — mọi hợp đồng/ghi chú KHÔNG ghi giờ (phần lớn lịch cũ) đều trượt.
 *    Kết thúc phải là NGÀY HÔM SAU.
 *  • Có giờ thì trước đây dựng `new Date("…T08:00:00")` — hiểu theo giờ MÁY CHỦ
 *    (UTC trên Vercel) rồi `toISOString()` gắn "Z", nên `timeZone` bị bỏ qua và
 *    lịch 8h sáng hiện thành 15h. Giờ gửi dạng "giờ treo" (không Z, không lệch)
 *    kèm `timeZone` — đúng cách Google hướng dẫn, không phụ thuộc giờ máy chủ.
 */
export const GCAL_TIME_ZONE = "Asia/Ho_Chi_Minh";

export type GCalTimes =
  | { start: { date: string }; end: { date: string } }
  | { start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } };

const pad2 = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DDTHH:MM:SS" (không múi giờ) của một Date đọc theo UTC. */
function floating(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:00`;
}

export function gcalEventTimes(date: string, time: string | null | undefined, durationMin = 120): GCalTimes {
  const mt = (time || "").match(/(\d{1,2}):(\d{2})/);
  // Tính hoàn toàn trên trục UTC như một "đồng hồ treo" — không bao giờ chạm múi giờ máy.
  const day = new Date(`${date}T00:00:00Z`);
  if (!mt) {
    const next = new Date(day.getTime() + 86_400_000).toISOString().slice(0, 10);
    return { start: { date }, end: { date: next } };
  }
  const start = new Date(day.getTime() + (+mt[1] * 60 + +mt[2]) * 60_000);
  const end = new Date(start.getTime() + Math.max(1, durationMin) * 60_000);
  return {
    start: { dateTime: floating(start), timeZone: GCAL_TIME_ZONE },
    end: { dateTime: floating(end), timeZone: GCAL_TIME_ZONE },
  };
}
