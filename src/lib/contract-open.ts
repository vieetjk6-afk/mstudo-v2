import "server-only";
import { isMissingColumn } from "@/lib/missing-column";
import { listExtraAlbums } from "@/lib/contract-extra-albums";

/**
 * BỎ / BẬT LẠI mật khẩu SĐT của một hợp đồng đã hoàn thành.
 *
 * Bỏ khoá: trang hợp đồng + trang riêng mở thẳng (xem portalAccess), và album của
 * hợp đồng cũng bỏ mật khẩu — mật khẩu cũ (đã băm) cất ở `portal_open_albums` để
 * bật lại đúng như trước mà studio không phải gõ lại.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Row = {
  id: string;
  owner_id: string;
  portal_open?: boolean | null;
  portal_open_albums?: Record<string, string> | null;
  gallery_album_id?: string | null;
  selection_album_id?: string | null;
};

export type OpenResult = { ok: true } | { ok: false; error: "not_migrated" | "server_error" };

const fail = (e: { code?: string; message?: string }): OpenResult => ({
  ok: false,
  error: isMissingColumn(e, "portal_open") || isMissingColumn(e, "portal_open_albums") ? "not_migrated" : "server_error",
});

/** `c` = dòng hợp đồng đọc bằng select("*"); caller đã kiểm quyền. */
export async function setContractOpen(db: Db, c: Row, open: boolean): Promise<OpenResult> {
  const saved: Record<string, string> = { ...(c.portal_open_albums ?? {}) };

  if (open) {
    const extras = (await listExtraAlbums(db, c.id)).rows.map((x) => x.albumId);
    const ids = [...new Set([c.gallery_album_id, c.selection_album_id, ...extras].filter(Boolean))] as string[];
    const { data, error } = ids.length
      ? await db.from("albums").select("id, password_hash").eq("owner_id", c.owner_id).in("id", ids)
      : { data: [], error: null };
    if (error) return fail(error);
    const locked = ((data ?? []) as { id: string; password_hash: string | null }[]).filter((a) => a.password_hash);
    for (const a of locked) saved[a.id] = a.password_hash as string;
    // Cất mật khẩu TRƯỚC khi gỡ khỏi album: hỏng giữa chừng thì không mất gì.
    const w = await db.from("studio_contracts").update({ portal_open: true, portal_open_albums: saved }).eq("id", c.id);
    if (w.error) return fail(w.error);
    if (locked.length) {
      const r = await db.from("albums").update({ password_hash: null }).eq("owner_id", c.owner_id).in("id", locked.map((a) => a.id));
      if (r.error) return fail(r.error);
    }
    return { ok: true };
  }

  // Bật lại: khoá trang trước, rồi trả mật khẩu cho album. Album studio đã tự đặt
  // mật khẩu MỚI trong lúc đó thì giữ mật khẩu mới.
  const w = await db.from("studio_contracts").update({ portal_open: false }).eq("id", c.id);
  if (w.error) return fail(w.error);
  for (const [albumId, hash] of Object.entries(saved)) {
    const r = await db.from("albums").update({ password_hash: hash }).eq("id", albumId).eq("owner_id", c.owner_id).is("password_hash", null);
    if (r.error) return fail(r.error);
  }
  const clear = await db.from("studio_contracts").update({ portal_open_albums: null }).eq("id", c.id);
  return clear.error ? fail(clear.error) : { ok: true };
}
