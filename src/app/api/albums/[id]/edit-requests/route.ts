import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { dsYeuCauStudio, studioDoi } from "@/lib/photo-edit-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * YÊU CẦU SỬA ẢNH — phía STUDIO (theo id album).
 *
 *   GET                                         → mọi yêu cầu, kèm tên + file ảnh
 *   PATCH {id, action: dang_sua|da_sua|moi, afterLink?, reply?}
 *
 * Quyền: đọc album qua phiên đăng nhập (RLS: chủ album / admin / nhân viên được
 * phép) rồi mới dùng khoá dịch vụ — giống các route quét của album.
 */
async function vaoCua(albumId: string): Promise<{ loi: NextResponse } | { db: ReturnType<typeof createAdminClient>; userId: string }> {
  const user = await requireUser();
  if (!user) return { loi: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const supabase = await createClient();
  const { data } = await supabase.from("albums").select("id").eq("id", albumId).maybeSingle();
  if (!data) return { loi: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  return { db: createAdminClient(), userId: user.id };
}

const loi = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error("[edit-requests]", msg);
  const thieuBang = /photo_edit_requests|does not exist|schema cache/i.test(msg);
  return NextResponse.json({ error: thieuBang ? "thieu_bang" : "loi_may_chu" }, { status: 500 });
};

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const cua = await vaoCua(id);
  if ("loi" in cua) return cua.loi;
  try {
    return NextResponse.json({ yeuCau: await dsYeuCauStudio(cua.db, id) });
  } catch (e) {
    return loi(e);
  }
}

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const cua = await vaoCua(id);
  if ("loi" in cua) return cua.loi;
  if (!rateLimit(`edit-req-studio:${cua.userId}`, 120, 60_000)) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 8000) return NextResponse.json({ error: "than_qua_lon" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  try {
    const r = await studioDoi(cua.db, id, body);
    return r.ok ? NextResponse.json({ yeuCau: r.yeuCau }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  } catch (e) {
    return loi(e);
  }
}
