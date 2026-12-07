import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncAlbumPhotos } from "@/lib/album-sync";
import { isMissingColumn } from "@/lib/missing-column";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Gom các lần đồng bộ lại album của hợp đồng mà MStudo Desktop xin sau mỗi đợt
 * tải ảnh lên Drive.
 *
 * Vì sao cần: vòng theo dõi của desktop chạy 10 giây một lần, tải từng đợt nhỏ
 * khi thợ chép ảnh từ thẻ nhớ ra, và sau MỖI đợt lại gọi prepare?resync. Mỗi
 * lần đồng bộ đọc toàn bộ danh sách ảnh của album từ Supabase + quét Drive — một
 * buổi là hàng chục lượt cho cùng một album, lưu lượng Supabase tăng vọt.
 *
 * Giờ: một hợp đồng chỉ đồng bộ tối đa mỗi RESYNC_MIN_GAP_MS. Yêu cầu đến sớm
 * hơn → ghi `drive_resync_pending_at` (còn nợ một lần) rồi thôi. Lần desktop hỏi
 * danh sách hợp đồng kế tiếp (/api/desktop/contracts?drive=1), máy chủ trả nợ
 * bằng flushPendingResyncs — đợt ảnh cuối cùng của buổi không bị bỏ sót.
 *
 * Database chưa chạy migration dong_bo_album_gom.sql (thiếu cột) → đồng bộ ngay
 * như trước, không gom.
 */
export const RESYNC_MIN_GAP_MS = 3 * 60 * 1000;
const PENDING_COL = "drive_resync_pending_at";

/** Đồng bộ ngay các album rồi ghi mốc drive_synced_at, xoá cờ còn nợ. */
async function syncNow(db: any, contractId: string, albumIds: string[]): Promise<void> {
  for (const id of albumIds) {
    try {
      await syncAlbumPhotos(db, id);
    } catch {
      /* bỏ qua — lần sau thử lại */
    }
  }
  const at = new Date().toISOString();
  const { error } = await db.from("studio_contracts").update({ drive_synced_at: at, [PENDING_COL]: null }).eq("id", contractId);
  if (error && isMissingColumn(error, PENDING_COL)) {
    await db.from("studio_contracts").update({ drive_synced_at: at }).eq("id", contractId);
  }
}

/**
 * Desktop xin đồng bộ lại album của hợp đồng. Trả "synced" (đã đồng bộ ngay) hoặc
 * "deferred" (vừa đồng bộ chưa lâu — đã ghi nợ, máy chủ tự trả bù sau).
 */
export async function requestContractResync(
  db: any,
  contract: { id: string; drive_synced_at?: string | null },
  albumIds: string[]
): Promise<"synced" | "deferred"> {
  const last = contract.drive_synced_at ? Date.parse(contract.drive_synced_at) : 0;
  if (last && Date.now() - last < RESYNC_MIN_GAP_MS) {
    const { error } = await db
      .from("studio_contracts")
      .update({ [PENDING_COL]: new Date().toISOString() })
      .eq("id", contract.id)
      .is(PENDING_COL, null); // đã nợ rồi thì giữ mốc cũ (nợ lâu nhất trả trước)
    // Không ghi nợ được (thiếu cột / lỗi khác) → đồng bộ ngay như cũ, thà tốn một
    // lượt còn hơn mất đợt ảnh.
    if (!error) return "deferred";
  }
  await syncNow(db, contract.id, albumIds);
  return "synced";
}

/**
 * Trả nợ đồng bộ: hợp đồng của studio đã nợ và lần đồng bộ cuối đã đủ lâu. Gọi
 * sau khi trả lời desktop (next/server `after`). Giới hạn vài hợp đồng mỗi lượt
 * để một lượt không kéo dài; còn lại để lượt sau.
 */
export async function flushPendingResyncs(ownerId: string, limit = 3): Promise<number> {
  const db = createAdminClient();
  const cutoff = new Date(Date.now() - RESYNC_MIN_GAP_MS).toISOString();
  const { data, error } = await db
    .from("studio_contracts")
    .select(`id, selection_album_id, gallery_album_id, drive_synced_at, ${PENDING_COL}`)
    .eq("owner_id", ownerId)
    .not(PENDING_COL, "is", null)
    .or(`drive_synced_at.is.null,drive_synced_at.lt.${cutoff}`)
    .order(PENDING_COL, { ascending: true })
    .limit(limit);
  if (error || !data?.length) return 0;
  for (const c of data as any[]) {
    const ids = [c.selection_album_id, c.gallery_album_id].filter(Boolean) as string[];
    await syncNow(db, c.id, ids);
  }
  return data.length;
}
