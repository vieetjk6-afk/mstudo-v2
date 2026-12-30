import { onlyUuids } from "./album-selection-save.ts";

/**
 * LINK CHIA SẺ RIÊNG TỪNG THƯ MỤC của album chọn ảnh — `/a/<slug>?f=<id>[,<id>…]`.
 *
 * Nhà trai / nhà gái mỗi bên một link, chỉ thấy ảnh thư mục của mình; lựa chọn vẫn
 * là MỘT danh sách chung của album (xem `changed` ở /api/a/[slug]/select). Link chỉ
 * để xem cho gọn, KHÔNG phải khoá: bỏ `?f=` là ra cả album. Một link gộp được nhiều
 * thư mục vì thư mục con được tách thành thư mục ngang hàng (xem album-subfolders).
 */
export function parseFolders(raw: unknown): string[] | null {
  if (typeof raw !== "string" || !raw) return null;
  return onlyUuids(raw.split(",").slice(0, 50));
}

export function folderPath(slug: string, ids: string[]): string {
  return `/a/${slug}${ids.length ? `?f=${ids.join(",")}` : ""}`;
}

/** Thu ảnh + thư mục về đúng những thư mục của link. `folders` null = cả album. */
export function pickFolders<P extends { source_id: string | null }, S extends { id: string }>(
  photos: P[],
  sources: S[],
  folders: string[] | null
): { photos: P[]; sources: S[] } {
  if (!folders) return { photos, sources };
  const want = new Set(folders);
  const src = sources.filter((s) => want.has(s.id));
  const ids = new Set<string | null>(src.map((s) => s.id));
  return { photos: photos.filter((p) => p.source_id !== null && ids.has(p.source_id)), sources: src };
}
