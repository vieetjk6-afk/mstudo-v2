/**
 * TIẾN ĐỘ CÔNG VIỆC — gom hợp đồng theo khâu cho khối đầu trang Tổng quan.
 *
 * KHÔNG import giá trị nào để desktop/test/studio-pipeline.mjs nạp thẳng được.
 *
 * Mỗi khâu kèm `href` mở danh sách hợp đồng đã lọc sẵn. Con số trên khâu PHẢI
 * bằng số dòng thấy sau khi bấm, nên luật gom ở đây và bộ lọc trong link đi
 * cùng nhau: đổi một bên là phải đổi bên kia (tham số đọc ở contractListPreset).
 *
 * Bản nháp không nằm trong khâu nào: khách chưa thấy nó, và nháp bỏ dở đã có
 * dòng nhắc riêng ở "Việc cần làm".
 */
export type PipelineStageKey = "sent" | "approved" | "in_progress" | "post_production" | "completed";

export type PipelineContract = {
  id: string;
  title: string;
  client_name: string | null;
  event_date: string | null;
  event_time: string | null;
  delivery_due: string | null;
  status: string;
  /** Số người đã phân công (không tính người từ chối). */
  crewCount: number;
};

export type PipelineStage = { key: PipelineStageKey; count: number; href: string; rows: PipelineContract[] };

const LIST = "/dashboard/studio/contracts";

/** Ngày đầu và ngày cuối của tháng chứa `today`. */
export function monthRange(today: string): { from: string; to: string } {
  const y = +today.slice(0, 4);
  const m = +today.slice(5, 7);
  return {
    from: `${today.slice(0, 7)}-01`,
    to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}

/** Buổi gần nhất sắp tới lên đầu, rồi buổi đã qua (mới → cũ), chưa có ngày xuống cuối. */
function byShoot(today: string) {
  const rank = (c: PipelineContract) => (!c.event_date ? 2 : c.event_date >= today ? 0 : 1);
  return (a: PipelineContract, b: PipelineContract) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const ka = `${a.event_date ?? ""} ${a.event_time || "99:99"}`;
    const kb = `${b.event_date ?? ""} ${b.event_time || "99:99"}`;
    return ra === 1 ? kb.localeCompare(ka) : ka.localeCompare(kb);
  };
}

/** Hậu kỳ: hạn giao gần nhất (kể cả đã trễ) lên đầu, chưa đặt hạn xuống cuối. */
const byDue = (a: PipelineContract, b: PipelineContract) =>
  (a.delivery_due ?? "9999").localeCompare(b.delivery_due ?? "9999");

/** Chia hợp đồng vào 5 khâu; mỗi khâu chỉ mang `perStage` thẻ đầu để vẽ. */
export function buildPipeline(list: readonly PipelineContract[], today: string, perStage = 2): PipelineStage[] {
  const month = monthRange(today);
  const stage = (
    key: PipelineStageKey,
    query: string,
    sort: (a: PipelineContract, b: PipelineContract) => number,
    keep: (c: PipelineContract) => boolean = () => true
  ): PipelineStage => {
    const rows = list.filter((c) => c.status === key && keep(c)).sort(sort);
    return { key, count: rows.length, href: `${LIST}?${query}`, rows: rows.slice(0, perStage) };
  };
  return [
    stage("sent", "view=sent", byShoot(today)),
    stage("approved", "status=approved", byShoot(today)),
    stage("in_progress", "status=in_progress", byShoot(today)),
    stage("post_production", "view=post", byDue),
    // Hoàn thành chỉ đếm buổi chụp TRONG THÁNG: đếm hết thì cột này chỉ phình to
    // mãi và lấn át bốn khâu đang chạy.
    stage(
      "completed",
      `view=completed&from=${month.from}&to=${month.to}`,
      byShoot(today),
      (c) => !!c.event_date && c.event_date >= month.from && c.event_date <= month.to
    ),
  ];
}
