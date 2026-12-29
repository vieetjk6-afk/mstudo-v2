import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { attachNewContractAlbum, insertContractAlbum } from "@/lib/studio-drive";
import { createFolderAlbum, loadStudioLocal } from "@/lib/local-album";
import { addExtraAlbum } from "@/lib/contract-extra-albums";

import { contractKind, kindHasPhotoWork } from "@/lib/contract-kind";

export const dynamic = "force-dynamic";

/**
 * Hợp đồng “Nhập link ảnh riêng” còn thiếu album (chọn ảnh hoặc giao khách) để
 * app cho gắn album tạo từ thư mục. Loại này không nằm trong danh sách đồng bộ
 * Drive (/api/desktop/contracts?drive=1) nên app hỏi riêng ở đây.
 * ?extra=1 (app 1.7+): cả hợp đồng đã đủ album (để thêm album cho sự kiện khác),
 * kèm `extra: true` khi máy chủ thêm được (đã chạy album_theo_su_kien.sql).
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const db = createAdminClient();
  const all = new URL(req.url).searchParams.get("extra") === "1";
  const extra = all && !(await db.from("contract_albums").select("id").limit(1)).error;
  let q = db
    .from("studio_contracts")
    .select("id, code, client_name, event_date, shoot_type, status, selection_album_id, gallery_album_id")
    .eq("owner_id", auth.ownerId)
    .eq("album_mode", "manual")
    .neq("status", "cancelled");
  if (!extra) q = q.or("selection_album_id.is.null,gallery_album_id.is.null");
  const { data, error } = await q.order("created_at", { ascending: false }).limit(300);
  if (error) return NextResponse.json({ contracts: [], extra }); // chưa có cột album_mode
  const contracts = (data ?? [])
    .filter((c) => kindHasPhotoWork(contractKind(c.shoot_type as never)))
    .map((c) => ({ id: c.id, code: c.code, client_name: c.client_name, event_date: c.event_date, hasSelection: !!c.selection_album_id, hasGallery: !!c.gallery_album_id }));
  return NextResponse.json({ contracts, extra }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * Album từ THƯ MỤC trên máy chính (vd buổi chụp lẻ chưa làm hợp đồng). Body
 * { title, role: "selection"|"delivery", contractId? } → { albumId, slug, token }.
 * contractId: gắn luôn vào ô album còn trống của hợp đồng (đã có → 409 has_album);
 * kèm extra: true → gắn làm album THÊM cho sự kiện khác, `title` là tên sự kiện khách thấy. Ảnh đăng sau bằng POST /api/desktop/local/publish { albumId }.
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
    if (body.extra === true) {
      const x = await addExtraAlbum(db, auth.ownerId, body.contractId, {
        label: title,
        role,
        make: async (opts) => {
          made = await createFolderAlbum(auth.ownerId, st, () => insertContractAlbum(db, auth.ownerId, opts));
          return "error" in made ? { id: null, error: made.error } : { id: made.albumId };
        },
      });
      if ("error" in x) return NextResponse.json({ error: x.error }, { status: x.error === "not_found" ? 404 : 409 });
      return NextResponse.json(made, { headers: { "Cache-Control": "no-store" } });
    }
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
