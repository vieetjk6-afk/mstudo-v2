import type { SupabaseClient } from "@supabase/supabase-js";
import { isDriveUrl } from "./drive.ts";

type SourceRow = {
  name: string | null;
  drive_url: string | null;
  kind: string | null;
  stage: string | null;
};

export type DriveFolderLink = { name: string; url: string };

/**
 * Chọn link Drive để dựng nút "File gốc (ảnh chọn)".
 *
 * Nguồn ĐÃ gắn stage='selection' thì nhận MỌI link Drive: `kind` chỉ do
 * isFolderLink() phỏng đoán từ dạng URL lúc lưu (chỉ khớp ".../folders/…"), nên
 * studio dán link chia sẻ dạng khác là nguồn thành "file" và nút biến mất dù
 * link vẫn mở đúng thư mục. Nguồn CHƯA gắn giai đoạn (stage == null) thì vẫn đòi
 * kind === "folder", nếu không một album ghép từ nhiều link file lẻ sẽ đẻ ra cả
 * danh sách nút vô nghĩa. Cùng quy tắc với nút "Tải file chỉnh sửa" ở
 * src/app/album/[slug]/page.tsx.
 */
export function pickOriginalLinks(sources: readonly SourceRow[]): DriveFolderLink[] {
  return sources
    .filter((x) => !!x.drive_url && isDriveUrl(x.drive_url) && (x.stage === "selection" || x.kind === "folder"))
    .map((x) => ({ name: friendlySourceName(x.name, "File gốc"), url: x.drive_url as string }));
}

/**
 * Link ảnh gốc studio tự dán ở Cài đặt album: nhận link Google Drive đầy đủ hoặc
 * id trần, trả link mở được; không hợp lệ → null. Bắt buộc http(s): link này
 * thành href trên trang khách ("javascript://drive.google.com/…" cũng có hostname).
 */
export function cleanOriginalUrl(url: string | null | undefined): string | null {
  const t = (url ?? "").trim();
  if (!isDriveUrl(t)) return null;
  if (/^[a-zA-Z0-9_-]+$/.test(t)) return `https://drive.google.com/drive/folders/${t}`;
  return /^https?:\/\//i.test(t) ? t : null;
}

/** Link ảnh gốc studio đã dán cho album. Database chưa có cột → coi như chưa dán. */
async function pastedOriginal(admin: SupabaseClient, albumId: string): Promise<DriveFolderLink[]> {
  const { data } = await admin.from("albums").select("original_url").eq("id", albumId).maybeSingle();
  const url = cleanOriginalUrl((data as { original_url?: string | null } | null)?.original_url);
  return url ? [{ name: "Ảnh gốc", url }] : [];
}

/**
 * Album lấy ảnh từ máy studio: thư mục nguồn chỉ chứa ẢNH THU NHỎ (1280px) trên
 * Drive mstudo — không bao giờ được đưa cho khách dưới tên "ảnh gốc".
 */
async function thumbOnly(admin: SupabaseClient, albumId: string): Promise<boolean> {
  const { data } = await admin.from("album_local").select("fallback").eq("album_id", albumId).maybeSingle();
  return data?.fallback === "thumb";
}

/**
 * Link cho nút "Tải ảnh gốc" ở album chọn ảnh: link studio tự dán, không có thì các
 * thư mục nguồn. `scoped` = khách mở link riêng từng thư mục (nhà trai / nhà gái):
 * link tự dán mở ra CẢ album nên không đưa cho họ.
 */
export async function getCustomerOriginals(
  admin: SupabaseClient,
  albumId: string,
  sources: readonly SourceRow[],
  scoped: boolean
): Promise<DriveFolderLink[]> {
  const pasted = scoped ? [] : await pastedOriginal(admin, albumId);
  if (pasted.length) return pasted;
  return (await thumbOnly(admin, albumId)) ? [] : pickFolderLinks(sources);
}

/** Tên nguồn để hiện cho KHÁCH: tên mặc định tiếng Anh cũ → tên tiếng Việt. */
export function friendlySourceName(name: string | null | undefined, fallback = "Thư mục ảnh"): string {
  const n = (name ?? "").trim();
  if (!n || /^(folder|file|untitled|new folder)$/i.test(n)) return fallback;
  return n;
}

/**
 * Link Drive trỏ tới MỘT FILE lẻ. Drive chỉ có đúng một dạng cho việc chia sẻ
 * một file (".../file/d/<id>/..."), nên đây là dấu hiệu chắc chắn; mọi dạng còn
 * lại ("/drive/folders/…", "open?id=…") studio dán vào album đều là thư mục.
 */
function laFileLe(url: string): boolean {
  return /\/file\/d\//.test(url);
}

/**
 * Nguồn là THƯ MỤC Drive — dùng cho nút "Tải ảnh gốc" ở album chọn ảnh của khách.
 *
 * Khác `pickOriginalLinks` ở chỗ loại link file lẻ: `stage` mặc định là
 * 'selection' cho mọi nguồn, nên nếu nhận cả link file thì một album ghép từ 30
 * ảnh lẻ sẽ đẻ ra menu 30 dòng — trong khi lời hứa của nút là "mở thư mục, lưu
 * cả loạt".
 *
 * KHÔNG dựa mỗi vào `kind`: cờ đó do isFolderLink() ĐOÁN từ dạng URL lúc lưu và
 * chỉ khớp ".../folders/…". Studio dán link chia sẻ dạng "open?id=…" — vẫn là
 * thư mục thật — thì nguồn bị ghi là "file" và nút tải biến mất, dù link mở ra
 * đúng thư mục ảnh. Đây chính là lỗi đã từng làm mất nút ở album giao khách
 * (xem desktop/test/album-buttons.mjs). Nên quy tắc là: nhận mọi link TRỪ link
 * file lẻ.
 */
export function pickFolderLinks(sources: readonly SourceRow[]): DriveFolderLink[] {
  return sources
    // Chỉ đưa ra link Google Drive thật — nguồn lỡ lưu link lạ không được thành
    // nút "Tải ảnh gốc" trên trang khách. Tên mặc định tiếng Anh cũ
    // ("Folder"/"File"/"Untitled") đổi thành tên đọc được.
    .filter((x) => !!x.drive_url && isDriveUrl(x.drive_url) && (x.kind === "folder" || !laFileLe(x.drive_url)))
    .map((x) => ({ name: friendlySourceName(x.name), url: x.drive_url as string }));
}

/**
 * Link Drive "file gốc" của giai đoạn chọn ảnh (JPG Goc), hiển thị bên trong
 * album giai đoạn hoàn thiện (giao khách) để khách có thể lấy file gốc.
 *
 * Hai trường hợp:
 *  - Dự án hợp nhất (1 album, đổi phase): folder nguồn stage='selection' nằm
 *    ngay trên album hoàn thiện này.
 *  - Đồng bộ Drive (2 album riêng): tìm hợp đồng có gallery_album_id = album này,
 *    rồi lấy folder nguồn giai đoạn chọn ảnh của selection_album_id.
 */
export async function getOriginalFolders(
  admin: SupabaseClient,
  galleryAlbumId: string,
  ownSources: SourceRow[]
): Promise<DriveFolderLink[]> {
  // Link studio tự dán thắng mọi nguồn.
  const pasted = await pastedOriginal(admin, galleryAlbumId);
  if (pasted.length) return pasted;

  // (A) folder giai đoạn chọn ảnh nằm ngay trên album này.
  const own = pickOriginalLinks(ownSources.filter((x) => x.stage === "selection"));
  if (own.length > 0) return (await thumbOnly(admin, galleryAlbumId)) ? [] : own;

  // (B) album chọn ảnh riêng, liên kết qua hợp đồng.
  // Hai hợp đồng cùng gắn một album → .maybeSingle() lỗi và trả null; lấy hợp
  // đồng mới nhất.
  const { data: contracts } = await admin
    .from("studio_contracts")
    .select("selection_album_id")
    .eq("gallery_album_id", galleryAlbumId)
    .order("created_at", { ascending: false })
    .limit(1);
  const selectionAlbumId = (contracts?.[0] as { selection_album_id?: string | null } | undefined)?.selection_album_id;
  if (!selectionAlbumId) return [];
  const selPasted = await pastedOriginal(admin, selectionAlbumId);
  if (selPasted.length) return selPasted;
  if (await thumbOnly(admin, selectionAlbumId)) return [];

  const { data: selSources } = await admin
    .from("album_sources")
    .select("name, drive_url, kind, stage")
    .eq("album_id", selectionAlbumId)
    .order("position");
  return pickOriginalLinks(
    ((selSources ?? []) as SourceRow[]).filter((x) => x.stage === "selection" || x.stage == null)
  );
}
