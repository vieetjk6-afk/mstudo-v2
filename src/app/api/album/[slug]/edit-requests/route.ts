import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIpDurable } from "@/lib/rate-limit";
import { moCuaAlbumKhach } from "@/lib/album-guest-gate";
import { bamKhoaKhach, dsYeuCau, khachQuyet, taoYeuCau } from "@/lib/photo-edit-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * YÊU CẦU SỬA ẢNH — phía KHÁCH (theo slug album).
 *
 *   GET   (header x-album-password)        → yêu cầu của CHÍNH khách này
 *   Mọi lượt gọi kèm header x-edit-key: khoá ngẫu nhiên trình duyệt tự giữ —
 *   khách chỉ thấy / duyệt yêu cầu của mình (xem bamKhoaKhach).
 *   POST  {photoId, marks, note, password}  → tạo yêu cầu, báo studio
 *   PATCH {id, action: duyet|sua_tiep, note?, password}
 *
 * Cùng cánh cửa mật khẩu với ảnh trong album (@/lib/album-guest-gate).
 */
const loi = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  const thieuBang = /photo_edit_requests|does not exist|schema cache/i.test(msg);
  return NextResponse.json({ error: thieuBang ? "chua_bat" : "loi_may_chu" }, { status: thieuBang ? 503 : 500 });
};

async function docThan(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (text.length > 8000) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export async function GET(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = await limitByIpDurable(req, `edit-req-get:${slug}`, 60, 60_000, { failClosed: false });
  if (limited) return limited;
  const db = createAdminClient();
  const cua = await moCuaAlbumKhach(db, req, slug, (req.headers.get("x-album-password") ?? "").trim());
  if ("loi" in cua) return cua.loi;
  try {
    return NextResponse.json({ yeuCau: await dsYeuCau(db, cua.album.id, bamKhoaKhach(req.headers.get("x-edit-key"))) });
  } catch (e) {
    return loi(e);
  }
}

export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = await limitByIpDurable(req, `edit-req-post:${slug}`, 20, 60_000, { failClosed: false });
  if (limited) return limited;
  const body = await docThan(req);
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const db = createAdminClient();
  const cua = await moCuaAlbumKhach(db, req, slug, String(body.password ?? "").trim());
  if ("loi" in cua) return cua.loi;
  try {
    const r = await taoYeuCau(db, cua.album, bamKhoaKhach(req.headers.get("x-edit-key")), body);
    return r.ok ? NextResponse.json({ yeuCau: r.yeuCau }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  } catch (e) {
    return loi(e);
  }
}

export async function PATCH(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = await limitByIpDurable(req, `edit-req-patch:${slug}`, 30, 60_000, { failClosed: false });
  if (limited) return limited;
  const body = await docThan(req);
  if (!body) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const db = createAdminClient();
  const cua = await moCuaAlbumKhach(db, req, slug, String(body.password ?? "").trim());
  if ("loi" in cua) return cua.loi;
  try {
    const r = await khachQuyet(db, cua.album, bamKhoaKhach(req.headers.get("x-edit-key")), body);
    return r.ok ? NextResponse.json({ yeuCau: r.yeuCau }) : NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
  } catch (e) {
    return loi(e);
  }
}
