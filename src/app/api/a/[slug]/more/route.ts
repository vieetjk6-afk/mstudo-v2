import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { sendPushToOwner } from "@/lib/push";
import { verifyAlbumAccess } from "@/lib/album-access";
import { cleanMoreNote, readSelectionLock } from "@/lib/album-lock";

export const dynamic = "force-dynamic";

/**
 * Khách đã chốt (lựa chọn đang KHOÁ — xem @/lib/album-lock) nhưng muốn chọn
 * thêm: gửi yêu cầu cho studio. Public (không đăng nhập), như /done.
 *
 * Route này KHÔNG tự mở khoá: mở lại là quyết định của studio (album có thể đã
 * sang bước lọc/chỉnh ảnh). Nó chỉ ghi yêu cầu lên album — studio thấy ngay ở
 * trang album, kèm nút "Mở lại cho khách chọn" — rồi báo chuông + push.
 *
 * Body { access?, note? } → { ok, lock }.
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const limited = limitByIp(req, `album-more:${params.slug}`, 4, 60_000);
  if (limited) return limited;

  const body = (await req.json().catch(() => ({}))) as { access?: string; note?: string };

  const admin = createAdminClient();
  const { data: album } = await admin
    .from("albums")
    .select("id, owner_id, title, status, password_hash")
    .eq("slug", params.slug)
    .single();
  if (!album || album.status !== "published") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (album.password_hash && !verifyAlbumAccess(album.id, album.password_hash, body.access)) {
    return NextResponse.json({ error: "wrong_password" }, { status: 401 });
  }

  const lock = await readSelectionLock(admin, album.id);
  // Chưa khoá thì khách cứ chọn tiếp — không có gì để xin.
  if (!lock.lockedAt) return NextResponse.json({ error: "not_locked", lock }, { status: 409 });

  const note = cleanMoreNote(body.note);
  const now = new Date().toISOString();
  const { error } = await admin
    .from("albums")
    .update({ selection_more_requested_at: now, selection_more_note: note })
    .eq("id", album.id);
  if (error) return NextResponse.json({ error: "server_error" }, { status: 500 });

  // Gửi lại trong 30 phút (sửa lời nhắn, bấm hai lần) thì chỉ cập nhật lời nhắn,
  // không rung điện thoại studio thêm lần nữa.
  const repeat = !!lock.moreRequestedAt && Date.now() - new Date(lock.moreRequestedAt).getTime() < 30 * 60_000;
  const message = `Khách xin chọn thêm ảnh cho album “${album.title}”` + (note ? `: “${note}”` : "");

  if (!repeat) {
    // Chuông: kind "selection" nên bấm vào mở thẳng trang album (nơi có nút mở lại).
    const notif = { owner_id: album.owner_id, kind: "selection", message };
    const { error: insErr } = await admin.from("studio_notifications").insert({ ...notif, album_id: album.id });
    if (insErr) await admin.from("studio_notifications").insert(notif);
    try {
      await sendPushToOwner(album.owner_id, {
        title: "Khách xin chọn thêm ảnh",
        body: message,
        url: `/dashboard/albums/${album.id}`,
        tag: `selection-more-${album.id}`,
      });
    } catch {
      /* push chưa cấu hình VAPID → bỏ qua */
    }
  }

  return NextResponse.json({ ok: true, lock: { ...lock, moreRequestedAt: now, moreNote: note } });
}
