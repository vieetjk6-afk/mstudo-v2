import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { verifyAlbumAccess } from "@/lib/album-access";
import { isDeliveryPhase } from "@/lib/album-phase";
import { chunk, onlyUuids } from "@/lib/album-selection-save";
import { HEART_BATCH } from "@/lib/album-hearts";

export const dynamic = "force-dynamic";

/**
 * Khách thả / bỏ tim ở album giao khách — public, không đăng nhập. Máy khách chỉ
 * gửi phần VỪA ĐỔI, và chỉ đụng được tim của chính nó (visitor tự sinh).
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
  const { data: album } = await admin
    .from("albums")
    .select("id, status, is_gallery, phase, password_hash, gallery_pinned")
    .eq("slug", slug)
    .maybeSingle();
  if (!album || album.status !== "published" || !isDeliveryPhase(album)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Cùng điều kiện khoá với trang /album/[slug]: gallery ghim thì không hỏi mật khẩu.
  if (!album.gallery_pinned && album.password_hash && !verifyAlbumAccess(album.id, album.password_hash, body.access)) {
    return NextResponse.json({ error: "wrong_password" }, { status: 401 });
  }

  const failed = () => NextResponse.json({ error: "save_failed" }, { status: 503 });

  for (const part of chunk(add)) {
    // Chỉ nhận ảnh thật sự thuộc album này.
    const { data: photos, error } = await admin.from("photos").select("id, name").eq("album_id", album.id).in("id", part);
    if (error) return failed();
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
    if (up.error) return failed();
  }
  for (const part of chunk(remove)) {
    const { error } = await admin
      .from("album_hearts")
      .delete()
      .eq("album_id", album.id)
      .eq("visitor_id", visitor)
      .in("photo_id", part);
    if (error) return failed();
  }

  return NextResponse.json({ ok: true });
}
