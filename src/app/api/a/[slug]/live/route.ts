import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { verifyAlbumAccess } from "@/lib/album-access";
import { albumDataVersion, loadAlbumPhotos } from "@/lib/album-data-cache";
import { parseFolders, pickFolders } from "@/lib/album-folders";
import { loadAlbumLocal } from "@/lib/local-album";
import { albumViewLocked } from "@/lib/album-phase";

export const dynamic = "force-dynamic";

/**
 * Danh sách ảnh MỚI NHẤT của album chọn ảnh — trang khách gọi khi studio đang
 * đăng dần ảnh từ máy (app desktop báo "còn N ảnh"), để ảnh mới tự hiện mà
 * khách không phải tải lại trang. Cùng cách lọc nguồn với src/app/a/[slug]/page.tsx.
 * Giai đoạn chọn ảnh thì xem tự do; album khoá xem (xem albumViewLocked) cần vé
 * mở khoá (x-album-access).
 */
export async function GET(req: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const limited = limitByIp(req, `album-live:${params.slug}`, 30, 60_000);
  if (limited) return limited;
  const admin = createAdminClient();
  const { data: album } = await admin
    .from("albums")
    .select("id, owner_id, status, password_hash, phase, is_gallery")
    .eq("slug", params.slug)
    .single();
  if (!album || album.status !== "published") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (albumViewLocked(album) && !verifyAlbumAccess(album.id, album.password_hash, req.headers.get("x-album-access"))) {
    return NextResponse.json({ error: "locked" }, { status: 401 });
  }

  const version = await albumDataVersion(album.id);
  const [p, { data: s }, local] = await Promise.all([
    loadAlbumPhotos(album.id, "id, drive_file_id, name, source_id, position", version),
    admin.from("album_sources").select("id, name, position, stage").eq("album_id", album.id).order("position"),
    loadAlbumLocal(admin, album.id, album.owner_id),
  ]);
  const selSources = (s ?? []).filter((x) => x.stage !== "delivery");
  const selIds = new Set(selSources.map((x) => x.id));
  const filtered = (p ?? []).filter((ph) => !ph.source_id || selIds.has(ph.source_id));
  // Link riêng từng thư mục (?f=) chỉ nhận ảnh của thư mục đó.
  const { photos, sources: shown } = pickFolders(
    filtered.length > 0 ? filtered : (p ?? []),
    filtered.length > 0 ? selSources : (s ?? []),
    parseFolders(new URL(req.url).searchParams.get("f"))
  );
  return NextResponse.json(
    { photos, sources: shown.map(({ id, name, position }) => ({ id, name, position })), local },
    { headers: { "Cache-Control": "no-store" } }
  );
}
