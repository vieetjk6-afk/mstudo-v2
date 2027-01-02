import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIpDurable } from "@/lib/rate-limit";
import { pickFolderLinks } from "@/lib/album-original";
import { isLocalPhotoAlbum } from "@/lib/studio-drive";
import { faceChips } from "@/lib/face-people";
import { tienDoChoKhach } from "@/lib/face-pending";
import { effectivePlan, planAllowsFaceSearch, type Plan } from "@/lib/plans";
import { mintAlbumAccess, verifyAlbumAccess } from "@/lib/album-access";
import { albumDataVersion, loadAlbumPeopleCached, loadAlbumPhotos } from "@/lib/album-data-cache";
import { parseFolders } from "@/lib/album-folders";
import { loadAlbumLocal } from "@/lib/local-album";
import { readSelectionLock } from "@/lib/album-lock";

export const dynamic = "force-dynamic";

/**
 * Verify an album password (if any) and return the photo list.
 * Public endpoint — uses the service role to read a published album, but only
 * returns photos when the password check passes.
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const { password, access, f } = (await req.json().catch(() => ({}))) as {
    password?: string;
    /** Vé đã phát lần trước (máy khách nhớ lại) — thay cho gõ lại mật khẩu. */
    access?: string;
    /** Link riêng từng thư mục: chỉ trả link Drive của các thư mục này. */
    f?: string;
  };
  // H7: chặn dò mật khẩu album (giới hạn theo IP + slug). Vé là HMAC, không dò
  // được, nên đếm riêng: khách tải lại trang không ăn vào lượt gõ mật khẩu.
  const byTicket = typeof access === "string" && !!access;
  const limited = byTicket
    ? await limitByIpDurable(req, `album-ve:${params.slug}`, 60, 60_000, { failClosed: false })
    : await limitByIpDurable(req, `album-pw:${params.slug}`, 10, 60_000, { failClosed: true });
  if (limited) return limited;

  const admin = createAdminClient();

  const { data: album } = await admin
    .from("albums")
    .select("id, owner_id, status, password_hash, download_enabled")
    .eq("slug", params.slug)
    .single();

  if (!album || album.status !== "published") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (album.password_hash) {
    const ok = byTicket
      ? verifyAlbumAccess(album.id, album.password_hash, access)
      : password
        ? await bcrypt.compare(password, album.password_hash)
        : false;
    if (!ok) {
      return NextResponse.json({ error: "wrong_password" }, { status: 401 });
    }
  }

  // Danh sách ảnh nhớ giữa các request (xem @/lib/album-data-cache) — chỉ sau khi
  // mật khẩu đã đúng ở trên.
  const version = await albumDataVersion(album.id);
  const photos = await loadAlbumPhotos(album.id, "id, drive_file_id, name, source_id, position", version);

  const { data: sources } = await admin
    .from("album_sources")
    .select("id, name, position, stage, drive_url, kind")
    .eq("album_id", album.id)
    .order("position");

  // Link thư mục Drive — chỉ trả về khi studio cho phép khách tải, vì link mở ra
  // CẢ album. Cùng quy tắc quyền với src/app/a/[slug]/page.tsx.
  const { data: owner } = await admin
    .from("profiles")
    .select("role, can_zip, plan, plan_expires_at")
    .eq("id", album.owner_id)
    .maybeSingle();
  // Mở thư mục Drive KHÔNG khoá theo gói: Google tự phục vụ file nên hệ thống
  // không tốn byte nào. Vẫn theo cờ "cho phép tải" của album. Cùng luật với
  // src/app/a/[slug]/page.tsx — hai đường lệch nhau là album CÓ mật khẩu hiện
  // khác album không mật khẩu.
  const allowDrive = album.download_enabled !== false;
  // Tìm ảnh theo khuôn mặt: chỉ Photographer Plus & Studio. Phải chốt ở ĐÂY nữa,
  // không chỉ ở trang: album CÓ MẬT KHẨU nhận toàn bộ khuôn mặt qua route này,
  // nên bỏ sót chỗ này là để ngỏ đúng những album mà trang chưa gửi gì.
  const canFaceSearch = planAllowsFaceSearch(
    effectivePlan(owner?.plan as Plan, owner?.plan_expires_at),
    owner?.role === "admin",
  );
  const folders = parseFolders(f);
  // Album lấy ảnh từ máy studio: thư mục nguồn chỉ có ảnh thu nhỏ → không đưa link.
  const driveFolders = allowDrive && !(await isLocalPhotoAlbum(admin, album.id))
    ? pickFolderLinks((sources ?? []).filter((x) => x.stage !== "delivery" && (!folders || folders.includes(x.id))))
    : [];

  const [{ data: sel }, { data: dis }, peopleData, local, lock] = await Promise.all([
    admin.from("selections").select("photo_id, client_note").eq("album_id", album.id),
    admin.from("dislikes").select("photo_id, client_note").eq("album_id", album.id),
    // Nhóm người studio đã lưu — cùng dữ liệu mà trang không mật khẩu dựng sẵn
    // ở src/app/a/[slug]/page.tsx (xem @/lib/face-people-load).
    loadAlbumPeopleCached(album.id, canFaceSearch, version).catch(() => ({ people: [], links: [] })),
    // Album lấy ảnh từ máy studio: link ảnh có khoá ký nên CHỈ gửi sau khi mật
    // khẩu đúng (trang không gửi cho album có mật khẩu). Xem LocalAlbumImg.
    loadAlbumLocal(admin, album.id, album.owner_id),
    // Khách đã chốt gửi studio ⇒ trang mở ở chế độ chỉ xem (xem @/lib/album-lock).
    readSelectionLock(admin, album.id),
  ]);
  const selected = (sel ?? []).map((s) => s.photo_id);
  const disliked = (dis ?? []).map((d) => d.photo_id);
  const notes: Record<string, string> = {};
  for (const s of sel ?? []) if (s.client_note) notes[s.photo_id] = s.client_note;
  for (const d of dis ?? []) if (d.client_note) notes[d.photo_id] = d.client_note;

  const people = canFaceSearch
    ? faceChips(peopleData.people, peopleData.links, new Set((photos ?? []).map((p) => p.id)))
    : [];

  return NextResponse.json({
    photos: photos ?? [],
    sources: (sources ?? []).map(({ id, name, position }) => ({ id, name, position })),
    driveFolders,
    selected,
    disliked,
    notes,
    lock,
    people,
    // Vé cho phép ghi/đồng bộ lựa chọn về sau mà không phải gửi lại mật khẩu mỗi
    // lần (xem lib/album-access). Chỉ phát khi album CÓ mật khẩu — album mở thì
    // /select vốn công khai nên không cần vé.
    access: album.password_hash ? mintAlbumAccess(album.id, album.password_hash) : undefined,
    // Chưa có mặt nào: phân biệt "máy chủ đang quét tới đâu" với "quét rồi mà
    // album không có mặt người" — hai câu trả lời rất khác nhau cho khách.
    faceScan: canFaceSearch && people.length === 0 ? await tienDoChoKhach(admin, album.id) : null,
    local,
  });
}
