import type { SupabaseClient } from "@supabase/supabase-js";
import type { AlbumRow } from "@/app/dashboard/AlbumList";
import { fetchAllRows } from "@/lib/fetch-all-rows";

/** Hợp đồng mà một album thuộc về — đủ để hiện tên khách và hạn giao trên thẻ. */
export type AlbumContract = {
  id: string;
  code: string | null;
  client_name: string | null;
  client_phone: string | null;
  status: string;
  delivery_due: string | null;
};

type Row = AlbumContract & { selection_album_id: string | null; gallery_album_id: string | null };

/**
 * album_id → hợp đồng. Studio chưa dùng hợp đồng, hay câu này lỗi, thì trả Map
 * rỗng: thư viện vẫn hiện, chỉ thiếu tên khách. Mới tạo trước, nên album gắn
 * nhầm ở hai hợp đồng thì lấy hợp đồng mới nhất.
 */
export async function fetchAlbumContracts(supabase: SupabaseClient, ownerId: string): Promise<Map<string, AlbumContract>> {
  const out = new Map<string, AlbumContract>();
  if (!ownerId) return out;
  const rows = await fetchAllRows<Row>((from, to) =>
    supabase
      .from("studio_contracts")
      .select("id, code, client_name, client_phone, status, delivery_due, selection_album_id, gallery_album_id")
      .eq("owner_id", ownerId)
      .neq("status", "cancelled")
      .or("selection_album_id.not.is.null,gallery_album_id.not.is.null")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  for (const { selection_album_id, gallery_album_id, ...c } of rows) {
    // Đã có album giao riêng thì album chọn ảnh không còn "hạn giao" nào để nhắc.
    if (selection_album_id && !out.has(selection_album_id))
      out.set(selection_album_id, gallery_album_id && gallery_album_id !== selection_album_id ? { ...c, delivery_due: null } : c);
    if (gallery_album_id && !out.has(gallery_album_id)) out.set(gallery_album_id, c);
  }
  return out;
}

export function withContracts(rows: AlbumRow[], map: Map<string, AlbumContract>): AlbumRow[] {
  return map.size ? rows.map((a) => ({ ...a, contract: map.get(a.id) ?? null })) : rows;
}
