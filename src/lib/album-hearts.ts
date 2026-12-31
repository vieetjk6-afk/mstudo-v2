import type { SupabaseClient } from "@supabase/supabase-js";

/* Tim khách thả ở ALBUM GIAO KHÁCH (bảng album_hearts, xem
   supabase/migrations/tha_tim_album_giao.sql). Phần thuần + phần đọc, dùng
   chung cho trang khách, API và màn album của studio. */

/** Mỗi lượt gửi tối đa ngần này ảnh thêm / bỏ; nhiều hơn thì gửi tiếp lượt sau. */
export const HEART_BATCH = 500;

/** Mã chọn giả của nhóm "thả tim" khi hiện chung với lượt chọn (selections). */
export const HEART_SESSION = "hearts";
export const HEART_LABEL = "Thả tim ở album giao khách";

/** Phần chênh giữa tim đã gửi lên máy chủ và tim đang có trên máy khách. */
export function heartDiff(sent: Iterable<string>, now: Iterable<string>): { add: string[]; remove: string[] } {
  const s = new Set(sent);
  const n = new Set(now);
  return {
    add: [...n].filter((id) => !s.has(id)).slice(0, HEART_BATCH),
    remove: [...s].filter((id) => !n.has(id)).slice(0, HEART_BATCH),
  };
}

/**
 * Danh sách tim CHUNG vừa đọc từ máy chủ, cộng những thay đổi của máy này chưa
 * kịp gửi (chênh giữa `sent` và `mine`). `first`: lượt đọc đầu sau khi mở trang
 * chỉ giữ tim THÊM — bộ nhớ trình duyệt hỏng không được thành "bỏ hết tim".
 */
export function mergeHearts(server: string[], sent: string[], mine: Iterable<string>, first: boolean): string[] {
  const m = new Set(mine);
  const s = new Set(sent);
  const kept = first ? server : server.filter((id) => m.has(id) || !s.has(id));
  return [...new Set([...kept, ...[...m].filter((id) => !s.has(id))])];
}

export type HeartRow = { photo_id: string; photo_name: string; created_at: string };

/** Nhiều người cùng thả tim một ảnh → một dòng, cùng hình dạng với selections. */
export function heartPicks(rows: HeartRow[]) {
  const by = new Map<string, HeartRow>();
  for (const r of rows) if (!by.has(r.photo_id)) by.set(r.photo_id, r);
  return [...by.values()].map((r) => ({
    id: `heart:${r.photo_id}`,
    photo_id: r.photo_id,
    photo_name: r.photo_name,
    session_id: HEART_SESSION,
    client_name: HEART_LABEL as string | null,
    client_note: null as string | null,
    photographer_note: null as string | null,
    created_at: r.created_at,
  }));
}

/** Mọi dòng tim của album, hoặc null khi đọc lỗi. */
export async function loadHeartRows(db: SupabaseClient, albumId: string): Promise<HeartRow[] | null> {
  const rows: HeartRow[] = [];
  // PostgREST cắt mỗi lượt ở 1000 dòng; chặn trên để link bị spam không treo trang.
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db
      .from("album_hearts")
      .select("photo_id, photo_name, created_at")
      .eq("album_id", albumId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) {
      console.error("album_hearts:", error.code, error.message);
      return null;
    }
    rows.push(...((data ?? []) as HeartRow[]));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

/** Ảnh được thả tim của album. Database chưa có bảng → rỗng, trang vẫn chạy. */
export async function loadHeartPicks(db: SupabaseClient, albumId: string) {
  return heartPicks((await loadHeartRows(db, albumId)) ?? []);
}
