import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { insertContractAlbum } from "@/lib/studio-drive";
import { createFolderAlbum, loadStudioLocal } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/**
 * Album từ THƯ MỤC trên máy chính, không gắn hợp đồng (vd buổi chụp lẻ chưa
 * làm hợp đồng). Body { title, role: "selection"|"delivery" } → { albumId,
 * slug, token }. Ảnh đăng sau bằng POST /api/desktop/local/publish { albumId }.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  const title = typeof body?.title === "string" ? body.title.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) : "";
  const role = body?.role === "delivery" ? "delivery" : "selection";
  if (!title) return NextResponse.json({ error: "bad_title" }, { status: 400 });
  const db = createAdminClient();
  const st = await loadStudioLocal(db, auth.ownerId);
  if (!st?.device_id || st.device_id !== auth.deviceId) return NextResponse.json({ error: "not_main_device" }, { status: 409 });
  const r = await createFolderAlbum(auth.ownerId, st, () =>
    insertContractAlbum(db, auth.ownerId, { title, phase: role, isGallery: role === "delivery" })
  );
  if ("error" in r) return NextResponse.json(r, { status: 409 });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
