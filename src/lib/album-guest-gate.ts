import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { limitByIpDurable } from "@/lib/rate-limit";
import { verifyAlbumAccess } from "@/lib/album-access";
import { isDeliveryPhase } from "@/lib/album-phase";

export type AlbumKhach = {
  id: string;
  owner_id: string;
  title: string | null;
  status: string;
  password_hash: string | null;
  gallery_pinned: boolean | null;
  phase: string | null;
  is_gallery: boolean | null;
};

/**
 * CỬA VÀO cho các route khách gọi theo slug album (tìm theo chữ, yêu cầu sửa ảnh).
 *
 * Cùng luật với ảnh trong album (/api/album/[slug]/face-match): album chưa phát
 * hành → 404; album có mật khẩu → phải có mật khẩu, và lượt thử mật khẩu dùng
 * CHUNG hạn mức `gallery-pw` với /access để mọi cửa cộng lại vẫn chỉ 10 lượt
 * đoán mỗi phút — mật khẩu album hay chính là SĐT khách, dễ dò.
 *
 * `matKhau` nhận cả VÉ mở khoá do /access phát (mintAlbumAccess) lẫn mật khẩu
 * trần. Vé được kiểm trước và KHÔNG tốn lượt đoán: khách đã mở album tìm BIB
 * mười lần cũng không tự khoá mình (hay cả nhóm chung NAT ở sự kiện) khỏi /access.
 *
 * "Ghim vào thư mục chung" chỉ bỏ mật khẩu ở giai đoạn GIAO KHÁCH — đúng như
 * trang /album/[slug].
 *
 * `chiXem`: route chỉ ĐỌC (tìm ảnh). Album giai đoạn chọn ảnh xem tự do nên không
 * đòi mật khẩu; route GHI (yêu cầu sửa ảnh) thì vẫn đòi — xem albumViewLocked.
 */
export async function moCuaAlbumKhach(
  db: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  req: Request,
  slug: string,
  matKhau: string,
  { chiXem = false }: { chiXem?: boolean } = {}
): Promise<{ loi: NextResponse } | { album: AlbumKhach }> {
  const { data: album } = await db
    .from("albums")
    .select("id, owner_id, title, status, password_hash, gallery_pinned, phase, is_gallery")
    .eq("slug", slug)
    .maybeSingle();
  if (!album || album.status !== "published") return { loi: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  const boQuaMatKhau = isDeliveryPhase(album) ? !!album.gallery_pinned : chiXem;
  if (album.password_hash && !boQuaMatKhau && !verifyAlbumAccess(album.id, album.password_hash, matKhau)) {
    const pwLimited = await limitByIpDurable(req, `gallery-pw:${slug}`, 10, 60_000, { failClosed: true });
    if (pwLimited) return { loi: pwLimited };
    const ok = matKhau ? await bcrypt.compare(matKhau, album.password_hash) : false;
    if (!ok) return { loi: NextResponse.json({ error: "wrong_password" }, { status: 401 }) };
  }
  return { album: album as AlbumKhach };
}
