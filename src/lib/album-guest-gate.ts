import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { limitByIpDurable } from "@/lib/rate-limit";

export type AlbumKhach = { id: string; owner_id: string; title: string | null; status: string; password_hash: string | null; gallery_pinned: boolean | null };

/**
 * CỬA VÀO cho các route khách gọi theo slug album (tìm theo chữ, yêu cầu sửa ảnh).
 *
 * Cùng luật với ảnh trong album (/api/album/[slug]/face-match): album chưa phát
 * hành → 404; album có mật khẩu → phải có mật khẩu, và lượt thử mật khẩu dùng
 * CHUNG hạn mức `gallery-pw` với /access để mọi cửa cộng lại vẫn chỉ 10 lượt
 * đoán mỗi phút — mật khẩu album hay chính là SĐT khách, dễ dò.
 */
export async function moCuaAlbumKhach(
  db: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  req: Request,
  slug: string,
  matKhau: string
): Promise<{ loi: NextResponse } | { album: AlbumKhach }> {
  const { data: album } = await db
    .from("albums")
    .select("id, owner_id, title, status, password_hash, gallery_pinned")
    .eq("slug", slug)
    .maybeSingle();
  if (!album || album.status !== "published") return { loi: NextResponse.json({ error: "not_found" }, { status: 404 }) };
  if (!album.gallery_pinned && album.password_hash) {
    const pwLimited = await limitByIpDurable(req, `gallery-pw:${slug}`, 10, 60_000, { failClosed: true });
    if (pwLimited) return { loi: pwLimited };
    const ok = matKhau ? await bcrypt.compare(matKhau, album.password_hash) : false;
    if (!ok) return { loi: NextResponse.json({ error: "wrong_password" }, { status: 401 }) };
  }
  return { album: album as AlbumKhach };
}
