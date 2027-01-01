import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchInChunks } from "./fetch-all-rows";
import { isLiveDelivery } from "./contract-album";

/* Hợp đồng nào ĐÃ GIAO ẢNH rồi — một chỗ duy nhất cho mọi màn nhắc hạn giao
   (danh sách hợp đồng, Tổng quan, Bảng công việc, email nhắc việc hằng ngày).
   Trạng thái hợp đồng không nói được điều này: giao ảnh xong, hợp đồng vẫn nằm
   ở "đang hậu kỳ" tới khi studio bấm hoàn thành, và mỗi màn chỉ nhìn ngày + trạng
   thái thì cứ báo trễ giao mãi dù khách đã nhận ảnh. */

type Linked = {
  id: string;
  status: string;
  delivery_due: string | null;
  gallery_album_id: string | null;
  selection_album_id: string | null;
};

/**
 * id các hợp đồng mà khách đang xem được album giao (luật ở ./contract-album).
 * Chỉ hỏi cho hợp đồng chưa xong và có hạn giao.
 *
 * `db` phải là admin client: nhân viên không đọc được bảng albums của chủ. Vì
 * thế `rows` phải là danh sách ĐÃ lọc quyền, và `ownerId` khoá thêm một lần nữa
 * (null = cron, chạy cho mọi studio). Đọc lỗi thì trả tập rỗng — nhắc thừa còn
 * hơn sập màn.
 */
export async function deliveredContractIds(db: SupabaseClient, rows: readonly Linked[], ownerId: string | null): Promise<Set<string>> {
  const pending = rows.filter((c) => c.delivery_due && c.status !== "completed" && c.status !== "cancelled");
  const albumIds = [
    ...new Set(pending.flatMap((c) => [c.gallery_album_id, c.selection_album_id]).filter((x): x is string => !!x)),
  ];
  if (!albumIds.length) return new Set();
  const albums = await fetchInChunks<{ id: string; status: string; phase: string | null; is_gallery: boolean | null }>(
    albumIds,
    (chunk, from, to) => {
      let q = db.from("albums").select("id, status, phase, is_gallery").in("id", chunk);
      if (ownerId) q = q.eq("owner_id", ownerId);
      return q.order("id").range(from, to);
    },
  );
  const live = new Set(albums.filter(isLiveDelivery).map((a) => a.id));
  return new Set(
    pending.filter((c) => live.has(c.gallery_album_id ?? "") || live.has(c.selection_album_id ?? "")).map((c) => c.id),
  );
}
