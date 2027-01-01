/**
 * Hạn GIAO ẢNH của hợp đồng: còn mấy ngày, đã trễ chưa — một luật cho danh sách
 * hợp đồng, chi tiết hợp đồng và thư viện album.
 *
 * KHÔNG import gì để desktop/test/delivery-due.mjs nạp thẳng được.
 */

/** Còn từng này ngày trở xuống thì nhắc (màu hổ phách). */
export const DUE_SOON_DAYS = 7;
/** Lựa chọn nhanh "giao sau mấy ngày kể từ ngày chụp". */
export const DUE_PRESETS = [7, 14, 21, 30, 45] as const;

export type DueInput = {
  delivery_due?: string | null;
  status: string;
  /** Khách đã nhận album giao rồi. */
  delivered?: boolean | null;
};

export type DueInfo = { days: number; tone: "red" | "amber" | "gray"; label: string };

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * null = không có gì để nhắc: chưa đặt hạn, đã giao, còn nháp, đã xong, đã huỷ.
 * `today` là ngày VN dạng ISO (todayVN()).
 */
export function dueInfo(c: DueInput, today: string): DueInfo | null {
  const m = ISO.exec(c.delivery_due ?? "");
  if (!m || !ISO.test(today) || c.delivered) return null;
  if (c.status === "draft" || c.status === "completed" || c.status === "cancelled") return null;
  const days = Math.round((Date.parse(`${m[0]}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { days, tone: "red", label: `Trễ giao ${-days} ngày` };
  if (days === 0) return { days, tone: "red", label: "Giao hôm nay" };
  if (days <= DUE_SOON_DAYS) return { days, tone: "amber", label: `Giao trong ${days} ngày` };
  return { days, tone: "gray", label: `Hạn giao ${m[3]}/${m[2]}` };
}
