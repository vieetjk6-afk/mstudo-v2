import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { chuAlbumDuocTimChu, layViecChu, nhanLoChu, THAN_CHU_TOI_DA, xoaChu } from "@/lib/photo-text-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * ĐỌC CHỮ / SỐ BIB TRÊN MÁY STUDIO — máy chủ chỉ GIAO VIỆC và NHẬN KẾT QUẢ.
 *
 *   GET              → tiến độ + một trang ảnh còn chưa đọc chữ
 *   POST {ketQua}    → nhận một lô từ khoá, ghi photos.text_tokens
 *   DELETE           → xoá dữ liệu chữ cả album (quét lại từ đầu)
 *
 * Quyền: đọc album qua phiên đăng nhập (RLS: chủ album / admin / nhân viên được
 * phép), rồi mới dùng khoá dịch vụ. Album id chỉ lấy từ URL.
 */
async function vaoCua(albumId: string): Promise<{ loi: NextResponse } | { db: ReturnType<typeof createAdminClient>; userId: string }> {
  const user = await requireUser();
  if (!user) return { loi: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  const supabase = await createClient();
  const { data } = await supabase.from("albums").select("id").eq("id", albumId).maybeSingle();
  if (!data) return { loi: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  const db = createAdminClient();
  const { data: al } = await db.from("albums").select("owner_id").eq("id", albumId).maybeSingle();
  if (!(await chuAlbumDuocTimChu(db, al?.owner_id))) {
    return { loi: NextResponse.json({ ok: false, error: "goi_khong_co_tinh_nang" }, { status: 403 }) };
  }
  return { db, userId: user.id };
}

const loiJson = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error("[text-local]", msg);
  const thieuCot = /text_tokens|text_scanned_at|does not exist|schema cache/i.test(msg);
  return NextResponse.json({ ok: false, error: thieuCot ? "thieu_bang" : "loi_may_chu" }, { status: 500 });
};

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const cua = await vaoCua(id);
  if ("loi" in cua) return cua.loi;
  if (!rateLimit(`text-local-get:${cua.userId}`, 120, 60_000)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
  try {
    return NextResponse.json({ ok: true, ...(await layViecChu(cua.db, id)) });
  } catch (e) {
    return loiJson(e);
  }
}

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const cua = await vaoCua(id);
  if ("loi" in cua) return cua.loi;
  if (!rateLimit(`text-local-post:${cua.userId}`, 120, 60_000)) return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
  if (Number(req.headers.get("content-length") ?? 0) > THAN_CHU_TOI_DA) return NextResponse.json({ ok: false, error: "than_qua_lon" }, { status: 413 });
  let body: { ketQua?: unknown };
  try {
    const text = await req.text();
    if (text.length > THAN_CHU_TOI_DA) return NextResponse.json({ ok: false, error: "than_qua_lon" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  try {
    const r = await nhanLoChu(cua.db, id, body?.ketQua);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  } catch (e) {
    return loiJson(e);
  }
}

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const cua = await vaoCua(id);
  if ("loi" in cua) return cua.loi;
  try {
    await xoaChu(cua.db, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return loiJson(e);
  }
}
