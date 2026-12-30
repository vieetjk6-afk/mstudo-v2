import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIpDurable } from "@/lib/rate-limit";
import { moCuaAlbumKhach } from "@/lib/album-guest-gate";
import { chuanHoaTruyVan } from "@/lib/photo-text";
import { chuAlbumDuocTimChu, timTheoChu } from "@/lib/photo-text-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * KHÁCH TÌM ẢNH THEO SỐ BIB / CHỮ.
 *
 * POST {q, password?} → {photoIds, tuKhoa}. Câu gõ được chuẩn hoá bằng CÙNG hàm
 * với phía ghi (@/lib/photo-text) rồi so khớp CHÍNH XÁC bằng chỉ mục GIN — không
 * có LIKE quét bảng. Nhiều từ = phải có đủ cả (AND).
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = await limitByIpDurable(req, `text-search:${slug}`, 40, 60_000, { failClosed: false });
  if (limited) return limited;

  let body: { q?: unknown; password?: unknown };
  try {
    const text = await req.text();
    if (text.length > 2000) return NextResponse.json({ error: "bad_request" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const tv = chuanHoaTruyVan(String(body?.q ?? ""));
  if (!tv.ok) return NextResponse.json({ error: tv.loi }, { status: 400 });

  const db = createAdminClient();
  const cua = await moCuaAlbumKhach(db, req, slug, String(body?.password ?? "").trim(), { chiXem: true });
  if ("loi" in cua) return cua.loi;
  if (!(await chuAlbumDuocTimChu(db, cua.album.owner_id))) {
    return NextResponse.json({ error: "goi_khong_co_tinh_nang" }, { status: 403 });
  }
  try {
    const photoIds = await timTheoChu(db, cua.album.id, tv.tuKhoa);
    return NextResponse.json({ photoIds, tuKhoa: tv.tuKhoa });
  } catch {
    return NextResponse.json({ error: "loi_may_chu" }, { status: 500 });
  }
}
