import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { sendPushToOwner } from "@/lib/push";
import { verifyAlbumAccess } from "@/lib/album-access";
import { readSelectionLock } from "@/lib/album-lock";
import { isMissingColumn } from "@/lib/missing-column";

export const dynamic = "force-dynamic";

/**
 * Khách bấm "đã chọn xong" trên trang album → báo cho studio. Public (không đăng
 * nhập). HAI kênh:
 *   1. Chuông (studio_notifications) hiện trong dashboard — nơi việc này được
 *      lưu lại để studio xử lý, thông báo đẩy thì lướt qua là mất.
 *   2. Web-push: ĐÚNG MỘT tin cho mỗi người trong studio (xem @/lib/push).
 *
 * TRƯỚC ĐÂY CÓ KÊNH THỨ BA — Zalo cho chủ studio — và đã bỏ: một lần khách bấm
 * mà studio nhận tin ở ba chỗ thì phần lớn là phiền chứ không phải nhắc việc.
 * Cần báo ra ngoài giờ chỉ còn thông báo đẩy.
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  // Chặn spam nút báo (mỗi IP tối đa 6 lần/phút cho 1 album).
  const limited = limitByIp(req, `album-done:${params.slug}`, 6, 60_000);
  if (limited) return limited;

  const body = (await req.json().catch(() => ({}))) as { clientName?: string; access?: string };

  const admin = createAdminClient();
  const { data: album } = await admin
    .from("albums")
    .select("id, owner_id, title, status, password_hash")
    .eq("slug", params.slug)
    .single();
  if (!album || album.status !== "published") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Album có mật khẩu: chỉ khách đã mở khoá mới bấm được "đã chọn xong" — nếu
  // không, ai biết slug cũng bắn được thông báo (chuông + push) cho chủ.
  if (album.password_hash && !verifyAlbumAccess(album.id, album.password_hash, body.access)) {
    return NextResponse.json({ error: "wrong_password" }, { status: 401 });
  }

  // Đã khoá rồi (bấm hai lần, hay máy khác vừa chốt trước): không báo studio
  // thêm lần nữa — lựa chọn không đổi được từ lúc khoá nên chẳng có gì mới.
  const lock = await readSelectionLock(admin, album.id);
  if (lock.lockedAt) return NextResponse.json({ ok: true, lock });

  // Đếm số ảnh khách đã chọn + số ảnh khách không thích (dùng trong nội dung
  // thông báo — studio biết ngay là có danh sách ảnh cần xoá hay không).
  const [{ count }, { count: disCount }] = await Promise.all([
    admin.from("selections").select("id", { count: "exact", head: true }).eq("album_id", album.id),
    admin.from("dislikes").select("id", { count: "exact", head: true }).eq("album_id", album.id),
  ]);
  const n = count ?? 0;
  const nDis = disCount ?? 0;

  const who = body.clientName?.trim().slice(0, 120) || "Khách";
  const message =
    `${who} đã chọn xong ${n} ảnh cho album “${album.title}”` +
    (nDis > 0 ? ` · ${nDis} ảnh không thích cần xoá` : "");

  // 0) Ghi mốc chốt lên chính album. Đây là thứ giữ cho Thư viện album biết
  //    album nào đến lượt studio xử lý — thông báo thì lướt qua rồi trôi mất.
  //    Bọc riêng: DB chưa chạy migration album_selection_done.sql thì cột chưa
  //    có, và một lỗi ở đây không được phép nuốt mất cả chuông lẫn push.
  //    Cùng lượt KHOÁ lựa chọn (migrations/khoa_chon_anh.sql) và xoá yêu cầu chọn
  //    thêm đã xong. Chưa chạy migration đó thì lùi về chỉ ghi mốc chốt như cũ.
  const doneAt = new Date().toISOString();
  const lockPatch = { selection_locked_at: doneAt, selection_more_requested_at: null, selection_more_note: null };
  let { error: doneErr } = await admin
    .from("albums")
    .update({ selection_done_at: doneAt, ...lockPatch })
    .eq("id", album.id);
  let locked = !doneErr;
  if (doneErr && isMissingColumn(doneErr, "selection_")) {
    ({ error: doneErr } = await admin.from("albums").update({ selection_done_at: doneAt }).eq("id", album.id));
    locked = false;
  }
  if (doneErr) console.warn("[album-done] không ghi được selection_done_at:", doneErr.message);

  // 1) Chuông trong dashboard (bấm vào → mở thẳng album chọn ảnh).
  //    MỘT album chỉ giữ MỘT thông báo "chọn xong" chưa đọc: khách bấm "Báo lại
  //    studio" nhiều lần (hay nhiều thiết bị) thì cập nhật chính thông báo đó
  //    lên đầu, không chèn thêm — trước đây studio nhận 5 dòng y hệt trong một
  //    phút. Studio đã đọc rồi thì lần báo sau là tin mới, chèn dòng mới.
  const { data: prev, error: prevErr } = await admin
    .from("studio_notifications")
    .select("id, message, created_at")
    .eq("owner_id", album.owner_id)
    .eq("album_id", album.id)
    .eq("kind", "selection")
    .eq("read", false)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Báo lại y hệt (cùng số ảnh) trong vòng 30 phút → không rung điện thoại nữa.
  const repeat =
    !!prev && prev.message === message && Date.now() - new Date(prev.created_at).getTime() < 30 * 60_000;

  const now = new Date().toISOString();
  if (prev) {
    await admin.from("studio_notifications").update({ message, created_at: now }).eq("id", prev.id);
  } else {
    // Thử kèm album_id; nếu DB chưa có cột (chưa chạy lại schema.sql — khi đó
    // lượt tìm ở trên cũng lỗi) thì chèn không kèm để thông báo vẫn hiện.
    const notif = { owner_id: album.owner_id, kind: "selection", message };
    const { error: insErr } = prevErr
      ? { error: prevErr }
      : await admin.from("studio_notifications").insert({ ...notif, album_id: album.id });
    if (insErr) await admin.from("studio_notifications").insert(notif);
  }

  // 2) Web-push tới điện thoại chủ studio → mở album chọn ảnh.
  if (!repeat) {
    try {
      await sendPushToOwner(album.owner_id, {
        title: "Khách đã chọn ảnh xong",
        body: message,
        url: `/dashboard/albums/${album.id}`,
        tag: `selection-${album.id}`,
      });
    } catch {
      /* push chưa cấu hình VAPID → bỏ qua */
    }
  }

  return NextResponse.json({
    ok: true,
    count: n,
    disliked: nDis,
    lock: locked ? { lockedAt: doneAt, moreRequestedAt: null, moreNote: null } : null,
  });
}
