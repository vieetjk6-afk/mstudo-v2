import { isDeliveryPhase } from "./album-phase.ts";

/**
 * Album đang ở KHÂU nào — mỗi album đúng MỘT khâu, nên số đếm trên các nhóm lọc
 * cộng lại bằng tổng, và nhãn trên thẻ luôn khớp nhóm đang đứng.
 *
 * Giao khách xét TRƯỚC mốc khách chốt: mốc đó không tự xoá khi album chuyển sang
 * giao, xét sau thì album đã giao cứ nằm mãi ở "Cần lọc ảnh".
 */
export type AlbumStage = "done" | "waiting" | "empty" | "draft" | "delivery";

export function albumStage(a: {
  phase?: string | null;
  is_gallery?: boolean | null;
  status: string;
  photoCount?: number | null;
  selection_done_at?: string | null;
}): AlbumStage {
  const photos = a.photoCount ?? 0;
  if (isDeliveryPhase(a)) return "delivery";
  if (a.selection_done_at && photos > 0) return "done";
  if (a.status !== "published") return "draft";
  return photos === 0 ? "empty" : "waiting";
}
