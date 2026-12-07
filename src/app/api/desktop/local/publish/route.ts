import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { insertContractAlbum } from "@/lib/studio-drive";
import { cleanLocalId, isFolderAlbum, loadStudioLocal, publishFolderAlbum, publishLocal, type PublishFile } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/** Album lớn nhất nhận một lượt (album cưới vài nghìn ảnh). */
const MAX_FILES = 20_000;

/**
 * App desktop (máy chính) đăng danh sách ảnh của MỘT hợp đồng:
 * Body { contractId, files: [{ local_id, role: "selection"|"delivery", name, thumb_id? }] }
 * — hoặc { albumId, files } cho album tạo từ thư mục (không hợp đồng).
 * Trả các album + khoá ký link để máy chủ ảnh trên máy phục vụ đúng album.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  if ((!body?.contractId && !body?.albumId) || !Array.isArray(body?.files)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (body.files.length > MAX_FILES) return NextResponse.json({ error: "too_many_files" }, { status: 413 });

  const files: PublishFile[] = [];
  const seen = new Set<string>();
  for (const f of body.files as Record<string, unknown>[]) {
    const lid = cleanLocalId(f?.local_id);
    const role = f?.role === "delivery" ? "delivery" : f?.role === "selection" ? "selection" : null;
    const name = typeof f?.name === "string" ? f.name.slice(0, 255) : "";
    if (!lid || !role || !name || seen.has(lid)) continue;
    seen.add(lid);
    const thumb = typeof f?.thumb_id === "string" && /^[a-zA-Z0-9_-]{10,}$/.test(f.thumb_id) ? f.thumb_id : null;
    files.push({ local_id: lid, role, name, thumb_id: thumb });
  }

  const db = createAdminClient();
  const st = await loadStudioLocal(db, auth.ownerId);
  if (!st?.device_id || st.device_id !== auth.deviceId) return NextResponse.json({ error: "not_main_device" }, { status: 409 });
  if (body.albumId) {
    if (!(await isFolderAlbum(db, auth.ownerId, body.albumId))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    try {
      const r = await publishFolderAlbum(auth.ownerId, body.albumId, files, st);
      if ("error" in r) return NextResponse.json(r, { status: r.error === "album_gone" ? 404 : 409 });
      return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "publish_failed" }, { status: 500 });
    }
  }
  const { data: contract } = await db
    .from("studio_contracts")
    .select("id, owner_id, code, title, client_name, client_phone, event_date, drive_folder_id, selection_album_id, gallery_album_id")
    .eq("id", body.contractId)
    .maybeSingle();
  if (!contract || contract.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const label = [contract.code, contract.client_name].filter(Boolean).join(" · ") || contract.title || "Hợp đồng";
  try {
    const r = await publishLocal(auth.ownerId, contract, files, st, (role) =>
      insertContractAlbum(db, auth.ownerId, {
        title: role === "selection" ? `Chọn ảnh · ${label}` : `Giao khách · ${label}`,
        phase: role,
        isGallery: role === "delivery",
        clientName: contract.client_name,
        clientPhone: contract.client_phone,
        eventDate: contract.event_date,
      })
    );
    if ("error" in r) return NextResponse.json(r, { status: 409 });
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "publish_failed" }, { status: 500 });
  }
}
