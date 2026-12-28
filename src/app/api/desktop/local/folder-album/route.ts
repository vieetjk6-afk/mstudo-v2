import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { attachNewContractAlbum, insertContractAlbum } from "@/lib/studio-drive";
import { createFolderAlbum, loadStudioLocal } from "@/lib/local-album";

import { contractKind, kindHasPhotoWork } from "@/lib/contract-kind";

export const dynamic = "force-dynamic";

/**
 * Hợp đồng “Nhập link ảnh riêng” còn thiếu album (chọn ảnh hoặc giao khách) để
 * app cho gắn album tạo từ thư mục. Loại này không nằm trong danh sách đồng bộ
 * Drive (/api/desktop/contracts?drive=1) nên app hỏi riêng ở đây.
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { data, error } = await createAdminClient()
    .from("studio_contracts")
    .select("id, code, client_name, event_date, shoot_type, status, selection_album_id, gallery_album_id")
    .eq("owner_id", auth.ownerId)
    .eq("album_mode", "manual")
    .neq("status", "cancelled")
    .or("selection_album_id.is.null,gallery_album_id.is.null")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) return NextResponse.json({ contracts: [] }); // chưa có cột album_mode
  const contracts = (data ?? [])
    .filter((c) => kindHasPhotoWork(contractKind(c.shoot_type as never)))
    .map((c) => ({ id: c.id, code: c.code, client_name: c.client_name, event_date: c.event_date, hasSelection: !!c.selection_album_id, hasGallery: !!c.gallery_album_id }));
  return NextResponse.json({ contracts }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Album từ THƯ MỤC trên máy chính (vd buổi chụp lẻ chưa làm hợp đồng). Body
 * { title, role: "selection"|"delivery", contractId? } → { albumId, slug, token }.
 * contractId: gắn luôn vào ô album còn trống của hợp đồng (đã có → 409 has_album). Ảnh đăng sau bằng POST /api/desktop/local/publish { albumId }.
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
  if (typeof body?.contractId === "string" && body.contractId) {
    let made: Awaited<ReturnType<typeof createFolderAlbum>> | null = null;
    const a = await attachNewContractAlbum(
      auth.ownerId,
      body.contractId,
      role,
      async (_db, opts) => {
        made = await createFolderAlbum(auth.ownerId, st, () => insertContractAlbum(db, auth.ownerId, opts));
        return "error" in made ? { id: null, error: made.error } : { id: made.albumId };
      },
      title
    );
    if (!a.created) {
      return NextResponse.json({ error: a.albumId ? "has_album" : a.error || "album_create_failed" }, { status: a.error === "not_found" ? 404 : 409 });
    }
    return NextResponse.json(made, { headers: { "Cache-Control": "no-store" } });
  }
  const r = await createFolderAlbum(auth.ownerId, st, () =>
    insertContractAlbum(db, auth.ownerId, { title, phase: role, isGallery: role === "delivery" })
  );
  if ("error" in r) return NextResponse.json(r, { status: 409 });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
