import "server-only";
import { insertContractAlbum } from "@/lib/studio-drive";
import { contractKind, kindHasPhotoWork } from "@/lib/contract-kind";

/**
 * Album THÊM của hợp đồng — mỗi sự kiện một album (đính hôn + đám cưới = hai
 * album). Album chính vẫn ở selection_album_id / gallery_album_id của hợp đồng;
 * bảng contract_albums (migrations/album_theo_su_kien.sql) chỉ giữ album thêm.
 * Chưa chạy migration → đọc ra danh sách rỗng, `ready: false`.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type ExtraAlbum = { albumId: string; label: string };

/** Chặn trên số album thêm của một hợp đồng. */
export const MAX_EXTRA_ALBUMS = 10;

export const EXTRA_ERROR: Record<string, string> = {
  not_migrated: "Database chưa có bảng album theo sự kiện — chạy supabase/migrations/album_theo_su_kien.sql (hoặc cap-nhat.sql) rồi thử lại.",
  no_photo_work: "Hợp đồng makeup / thuê đồ không có album ảnh.",
  too_many: `Mỗi hợp đồng thêm tối đa ${MAX_EXTRA_ALBUMS} album.`,
  not_found: "Không tìm thấy hợp đồng hoặc album.",
  already_linked: "Album này đã gắn vào hợp đồng rồi.",
  bad_label: "Nhập tên sự kiện.",
};

export const cleanLabel = (v: unknown): string =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) : "";

const missingTable = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";

export async function listExtraAlbums(db: Db, contractId: string): Promise<{ ready: boolean; rows: ExtraAlbum[] }> {
  const { data, error } = await db.from("contract_albums").select("album_id, label").eq("contract_id", contractId).order("created_at");
  if (error) return { ready: !missingTable(error), rows: [] };
  return { ready: true, rows: (data ?? []).map((r: { album_id: string; label: string }) => ({ albumId: r.album_id, label: r.label })) };
}

/** Hợp đồng mà album này được gắn THÊM vào (mới nhất), hoặc null. */
export async function extraAlbumContract(db: Db, ownerId: string, albumId: string): Promise<string | null> {
  const { data } = await db
    .from("contract_albums")
    .select("contract_id")
    .eq("album_id", albumId)
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false })
    .limit(1);
  return (data?.[0]?.contract_id as string | undefined) ?? null;
}

/**
 * Những album ĐÃ CÓ ẢNH. Khách chỉ được thấy / nhận link album khi album có ảnh
 * (cổng khách, lời mời chọn ảnh, tin báo giao ảnh đều hỏi hàm này).
 */
export async function albumsWithPhotos(db: Db, ids: (string | null | undefined)[]): Promise<Set<string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const has = await Promise.all(
    uniq.map(async (id) => {
      const { data, error } = await db.from("photos").select("id").eq("album_id", id).limit(1);
      // Lỗi đọc tạm thời: đừng giấu album đang có ảnh của khách.
      return error ? true : !!data?.length;
    })
  );
  return new Set(uniq.filter((_, i) => has[i]));
}

type NewAlbumOpts = Parameters<typeof insertContractAlbum>[2];

/**
 * Gắn thêm một album vào hợp đồng. `albumId` = album có sẵn; không có thì tạo
 * album mới bằng `make` (mặc định: album trống). Caller đã kiểm quyền với hợp
 * đồng; hàm tự kiểm hợp đồng và album đều của `ownerId`.
 */
export async function addExtraAlbum(
  db: Db,
  ownerId: string,
  contractId: string,
  opts: {
    label: string;
    role?: "selection" | "delivery";
    albumId?: string;
    /** Tên album mới; bỏ trống = "<sự kiện> · <khách>". */
    title?: string;
    make?: (o: NewAlbumOpts) => Promise<{ id: string | null; error?: string }>;
  }
): Promise<{ albumId: string } | { error: string }> {
  const label = cleanLabel(opts.label);
  if (!label) return { error: "bad_label" };
  const { data: c } = await db
    .from("studio_contracts")
    .select("id, owner_id, code, client_name, client_phone, event_date, shoot_type, selection_album_id, gallery_album_id")
    .eq("id", contractId)
    .maybeSingle();
  if (!c || c.owner_id !== ownerId) return { error: "not_found" };
  if (!kindHasPhotoWork(contractKind(c.shoot_type as never))) return { error: "no_photo_work" };
  const cur = await listExtraAlbums(db, contractId);
  if (!cur.ready) return { error: "not_migrated" };
  if (cur.rows.length >= MAX_EXTRA_ALBUMS) return { error: "too_many" };

  let albumId = opts.albumId;
  if (albumId) {
    if ([c.selection_album_id, c.gallery_album_id, ...cur.rows.map((r) => r.albumId)].includes(albumId)) return { error: "already_linked" };
    const { data: al } = await db.from("albums").select("id, owner_id").eq("id", albumId).maybeSingle();
    if (!al || al.owner_id !== ownerId) return { error: "not_found" };
  } else {
    const role = opts.role ?? "selection";
    const o: NewAlbumOpts = {
      title: opts.title || `${label} · ${c.client_name || c.code || "Hợp đồng"}`,
      phase: role,
      isGallery: role === "delivery",
      clientName: c.client_name,
      clientPhone: c.client_phone,
      eventDate: c.event_date,
    };
    const made = opts.make ? await opts.make(o) : await insertContractAlbum(db, ownerId, o);
    if (!made.id) return { error: made.error || "album_create_failed" };
    albumId = made.id;
  }
  const { error } = await db.from("contract_albums").insert({ owner_id: ownerId, contract_id: contractId, album_id: albumId, label });
  if (error) {
    // Album vừa tạo mà không gắn được thì đừng để lại album mồ côi.
    if (!opts.albumId) await db.from("albums").delete().eq("id", albumId).eq("owner_id", ownerId);
    return { error: error.code === "23505" ? "already_linked" : missingTable(error) ? "not_migrated" : error.message };
  }
  return { albumId };
}

/** Gỡ album thêm khỏi hợp đồng — album vẫn còn trong thư viện. */
export async function removeExtraAlbum(db: Db, ownerId: string, contractId: string, albumId: string): Promise<boolean> {
  const { data } = await db
    .from("contract_albums")
    .delete()
    .eq("owner_id", ownerId)
    .eq("contract_id", contractId)
    .eq("album_id", albumId)
    .select("id");
  return !!data?.length;
}
