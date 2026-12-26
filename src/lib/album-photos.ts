import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminDriveUploadCtx } from "@/lib/mstudo-drive";

/**
 * ẢNH TỪ MÁY của Thiết kế album — giữ tạm trên Drive mstudo TRONG LÚC LÀM.
 *
 * Máy chủ chỉ mở phiên tải lên; byte ảnh đi thẳng từ trình duyệt lên Google.
 * Mỗi file mang dấu appProperties.mstudoAlbum = id chủ studio: chỉ xoá file có
 * dấu đó, nên id lạ do trình duyệt gửi lên không đụng được file khác trên Drive.
 * Album nhớ ảnh ở tpl.local[].d (id file Drive). Xuất xong / xoá album → xoá ảnh;
 * file sót lại do cleanupAlbumPhotos (cron hằng ngày) dọn.
 */

type Ctx = NonNullable<Awaited<ReturnType<typeof adminDriveUploadCtx>>>;
type Db = ReturnType<typeof createAdminClient>;

const FOLDER_NAME = "mstudo · Ảnh đang thiết kế album";
const FOLDER_MIME = "application/vnd.google-apps.folder";
export const MAX_UPLOAD_BATCH = 20;
export const MAX_PHOTO_BYTES = 80 * 1024 * 1024;
/** Drive còn ít hơn mức này thì ngừng nhận: logo, ảnh thiệp và bản sao lưu dùng chung Drive. */
const RESERVE_BYTES = 1024 * 1024 * 1024;
/** File mới hơn mức này có thể thuộc album chưa kịp lưu. */
const ORPHAN_MS = 2 * 86_400_000;

const isDriveId = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9_-]{10,100}$/.test(v);

/** Id file Drive mà một album đang dùng (từ tpl.local). */
export function photoIdsOf(local: unknown): string[] {
  return Array.isArray(local) ? local.map((m) => (m as { d?: unknown } | null)?.d).filter(isDriveId) : [];
}

async function photoFolder({ drive, folderId }: Ctx): Promise<string> {
  const found = await drive.files.list({
    q: `name = '${FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and '${folderId}' in parents and trashed = false`,
    fields: "files(id)", orderBy: "createdTime", pageSize: 1,
  });
  let id = found.data.files?.[0]?.id;
  if (!id) {
    const res = await drive.files.create({ requestBody: { name: FOLDER_NAME, mimeType: FOLDER_MIME, parents: [folderId] }, fields: "id" });
    id = res.data.id;
    if (!id) throw new Error("no_folder");
  }
  // "Ai có link xem được" ở thư mục, file bên trong thừa hưởng. Đặt lại vô hại, và
  // chữa được trường hợp lần tạo trước đứt giữa chừng.
  await drive.permissions.create({ fileId: id, requestBody: { role: "reader", type: "anyone" } });
  return id;
}

export type UploadAsk = { name: string; type: string; size: number };

/** Mở phiên tải lên cho từng ảnh. `origin`: trang gọi, để Google cho trình duyệt PUT vào phiên (CORS). */
export async function albumUploadSessions(
  ownerId: string, files: UploadAsk[], origin: string,
): Promise<{ sessions: (string | null)[] } | { error: "drive_not_connected" | "drive_full" }> {
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return { error: "drive_not_connected" };
  const { data } = await ctx.drive.about.get({ fields: "storageQuota(limit,usage)" });
  const limit = Number(data.storageQuota?.limit || 0); // không có limit = không giới hạn
  const need = files.reduce((n, f) => n + f.size, 0);
  if (limit && limit - Number(data.storageQuota?.usage || 0) < need + RESERVE_BYTES) return { error: "drive_full" };

  const parent = await photoFolder(ctx);
  const one = async (f: UploadAsk): Promise<string | null> => {
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": f.type,
        "X-Upload-Content-Length": String(f.size),
        Origin: origin,
      },
      body: JSON.stringify({ name: f.name.slice(0, 200), parents: [parent], appProperties: { mstudoAlbum: ownerId } }),
      cache: "no-store",
    });
    return res.ok ? res.headers.get("location") : null;
  };
  return { sessions: await Promise.all(files.map((f) => one(f).catch(() => null))) };
}

/** Mọi id ảnh mà các album còn lưu đang dùng. Đọc lỗi thì NÉM: thiếu một album là xoá nhầm ảnh của nó. */
async function usedPhotoIds(db: Db, ownerId?: string): Promise<Set<string>> {
  const used = new Set<string>(), PAGE = 500;
  for (let from = 0; ; from += PAGE) {
    let q = db.from("album_designs").select("id, local:tpl->local").order("id").range(from, from + PAGE - 1);
    if (ownerId) q = q.eq("owner_id", ownerId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    for (const r of data ?? []) for (const id of photoIdsOf((r as { local: unknown }).local)) used.add(id);
    if ((data?.length ?? 0) < PAGE) return used;
  }
}

async function removeAll({ drive }: Ctx, ids: string[], stop: () => boolean = () => false): Promise<number> {
  let n = 0;
  for (let i = 0; i < ids.length && !stop(); i += 10) {
    const ok = await Promise.all(ids.slice(i, i + 10).map((fileId) => drive.files.delete({ fileId }).then(() => true, () => false)));
    n += ok.filter(Boolean).length;
  }
  return n;
}

/** Xoá ảnh của album vừa bỏ — chỉ ảnh của đúng studio và không album nào khác còn dùng. */
export async function deleteAlbumPhotos(ownerId: string, ids: string[]): Promise<number> {
  const want = new Set(ids.filter(isDriveId));
  if (!want.size) return 0;
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return 0;
  const mine: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await ctx.drive.files.list({
      q: `appProperties has { key='mstudoAlbum' and value='${ownerId}' } and trashed = false`,
      fields: "nextPageToken, files(id)", pageSize: 1000, pageToken,
    });
    for (const f of res.data.files ?? []) if (f.id && want.has(f.id)) mine.push(f.id);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  const used = await usedPhotoIds(createAdminClient(), ownerId);
  return removeAll(ctx, mine.filter((id) => !used.has(id)));
}

/** Cron: dọn ảnh không album nào dùng (tải dở, xoá hụt, studio đã xoá tài khoản). */
export async function cleanupAlbumPhotos(budgetMs: number): Promise<{ ok: boolean; files: number; deleted: number; error?: string }> {
  const t0 = Date.now(), out = { ok: true, files: 0, deleted: 0 };
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return out; // chưa nối Drive thì chưa có ảnh nào ở đó
  try {
    const old: string[] = [], before = Date.now() - ORPHAN_MS;
    let pageToken: string | undefined;
    const parent = await photoFolder(ctx);
    do {
      const res = await ctx.drive.files.list({
        q: `'${parent}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, createdTime, appProperties)", pageSize: 1000, pageToken,
      });
      for (const f of res.data.files ?? []) {
        if (!f.id || !f.appProperties?.mstudoAlbum) continue;
        out.files++;
        if (Date.parse(f.createdTime || "") < before) old.push(f.id);
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
    if (!old.length) return out;
    // Đọc album SAU khi liệt kê file, để album vừa lưu xong vẫn được tính.
    const used = await usedPhotoIds(createAdminClient());
    out.deleted = await removeAll(ctx, old.filter((id) => !used.has(id)), () => Date.now() - t0 > budgetMs);
    return out;
  } catch (e) {
    return { ...out, ok: false, error: (e as Error)?.message || String(e) };
  }
}
