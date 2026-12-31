import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { verifyAlbumAccess } from "@/lib/album-access";
import { isDeliveryPhase } from "@/lib/album-phase";
import { chunk, onlyUuids } from "@/lib/album-selection-save";
import { HEART_BATCH, loadHeartRows } from "@/lib/album-hearts";

export const dynamic = "force-dynamic";

/** Album giao khách đang mở được với vé này, hoặc câu trả lời lỗi. */
async function openAlbum(admin: ReturnType<typeof createAdminClient>, slug: string, access?: string | null) {
  const { data: album } = await admin
    .from("albums")
    .select("id, status, is_gallery, phase, password_hash, gallery_pinned")
    .eq("slug", slug)
    .maybeSingle();
  if (!album || album.status !== "published" || !isDeliveryPhase(album)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Cùng điều kiện khoá với trang /album/[slug]: gallery ghim thì không hỏi mật khẩu.
  if (!album.gallery_pinned && album.password_hash && !verifyAlbumAccess(album.id, album.password_hash, access)) {
    return NextResponse.json({ error: "wrong_password" }, { status: 401 });
  }
  return album as { id: string };
}

/** Danh sách tim chung của album. */
export async function GET(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = limitByIp(req, `album-hearts-doc:${slug}`, 120, 60_000);
  if (limited) return limited;
  const admin = createAdminClient();
  const album = await openAlbum(admin, slug, req.headers.get("x-album-access"));
  if (album instanceof NextResponse) return album;
  const rows = await loadHeartRows(admin, album.id);
  if (!rows) return NextResponse.json({ error: "not_ready" }, { status: 503 });
  return NextResponse.json({ hearts: [...new Set(rows.map((r) => r.photo_id))] }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Khách thả / bỏ tim ở album giao khách — public, không đăng nhập. Mỗi album MỘT
 * danh sách tim chung: ai cầm link cũng thấy và sửa được, như lượt chọn ảnh. Máy
 * khách chỉ gửi phần VỪA ĐỔI nên hai máy cùng thả không ghi đè nhau.
 *
 * Body: { visitor: string, add: string[], remove: string[], access?: string }
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = limitByIp(req, `album-hearts:${slug}`, 60, 60_000);
  if (limited) return limited;

  const body = ((await req.json().catch(() => null)) ?? {}) as {
    visitor?: unknown;
    add?: unknown;
    remove?: unknown;
    access?: string;
  };
  const visitor = typeof body.visitor === "string" ? body.visitor : "";
  if (!/^[\w-]{8,64}$/.test(visitor)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const ids = (v: unknown) =>
    onlyUuids((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").slice(0, HEART_BATCH));
  const add = ids(body.add);
  const remove = ids(body.remove);

  const admin = createAdminClient();
  const album = await openAlbum(admin, slug, body.access);
  if (album instanceof NextResponse) return album;

  const failed = (e: { code?: string; message?: string }) => {
    console.error("album_hearts:", e.code, e.message);
    return NextResponse.json({ error: "save_failed" }, { status: 503 });
  };

  for (const part of chunk(add)) {
    // Chỉ nhận ảnh thật sự thuộc album này.
    const { data: photos, error } = await admin.from("photos").select("id, name").eq("album_id", album.id).in("id", part);
    if (error) return failed(error);
    const rows = (photos ?? []).map((p) => ({
      album_id: album.id,
      photo_id: p.id as string,
      photo_name: (p.name as string) ?? "",
      visitor_id: visitor,
    }));
    if (rows.length === 0) continue;
    const up = await admin
      .from("album_hearts")
      .upsert(rows, { onConflict: "album_id,visitor_id,photo_id", ignoreDuplicates: true });
    if (up.error) return failed(up.error);
  }
  // Danh sách chung: bỏ tim là bỏ của cả album, dù máy nào đã thả.
  for (const part of chunk(remove)) {
    const { error } = await admin
      .from("album_hearts")
      .delete()
      .eq("album_id", album.id)
      .in("photo_id", part);
    if (error) return failed(error);
  }

  return NextResponse.json({ ok: true });
}
