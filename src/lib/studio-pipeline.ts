/**
 * TIẾN ĐỘ CÔNG VIỆC — gom hợp đồng theo khâu cho dải số đầu trang Tổng quan.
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

export type PipelineContract = { status: string; event_date: string | null };

export type PipelineStage = { key: PipelineStageKey; count: number; href: string };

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

/** Đếm hợp đồng ở 5 khâu, kèm link mở đúng danh sách đã đếm. */
export function buildPipeline(list: readonly PipelineContract[], today: string): PipelineStage[] {
  const month = monthRange(today);
  const stage = (key: PipelineStageKey, query: string, keep: (c: PipelineContract) => boolean = () => true): PipelineStage => ({
    key,
    count: list.filter((c) => c.status === key && keep(c)).length,
    href: `${LIST}?${query}`,
  });
  return [
    stage("sent", "view=sent"),
    stage("approved", "status=approved"),
    stage("in_progress", "status=in_progress"),
    stage("post_production", "view=post"),
    // Hoàn thành chỉ đếm buổi chụp TRONG THÁNG: đếm hết thì số này chỉ phình to
    // mãi và lấn át bốn khâu đang chạy.
    stage(
      "completed",
      `view=completed&from=${month.from}&to=${month.to}`,
      (c) => !!c.event_date && c.event_date >= month.from && c.event_date <= month.to
    ),
  ];
}
