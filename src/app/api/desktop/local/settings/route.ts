import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner, studioDriveAllowed } from "@/lib/desktop/auth";
import { loadStudioLocal, missingTable, publicSettings } from "@/lib/local-album";
import { validFolderFormat } from "@/lib/local-album-core";

export const dynamic = "force-dynamic";

const MODES = ["drive", "local"];

/**
 * Đổi cài đặt "Album từ máy studio". Body (đều tuỳ chọn):
 *   { driveSync: bool, linkMode: "drive"|"local", folderFormat: string|null }
 *   { contractId, contractLinkMode: "drive"|"local"|null }   — riêng 1 hợp đồng
 * Định dạng tên thư mục mới chỉ áp dụng cho hợp đồng tạo SAU lúc lưu.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  const db = createAdminClient();
  const now = new Date().toISOString();

  if (body?.contractId) {
    const mode = body.contractLinkMode;
    if (mode !== null && !MODES.includes(mode)) return NextResponse.json({ error: "bad_mode" }, { status: 400 });
    const { data: c } = await db.from("studio_contracts").select("id, owner_id").eq("id", body.contractId).maybeSingle();
    if (!c || c.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const { error } = await db
      .from("contract_local")
      .upsert({ contract_id: c.id, owner_id: auth.ownerId, link_mode: mode, updated_at: now }, { onConflict: "contract_id" });
    if (error) return NextResponse.json({ error: missingTable(error) ? "migration_missing" : error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const patch: Record<string, unknown> = { owner_id: auth.ownerId, updated_at: now };
  if (typeof body?.driveSync === "boolean") patch.drive_sync = body.driveSync;
  // Gói Photographer Plus không có Drive của studio: luôn tắt đồng bộ, luôn link máy.
  if (!studioDriveAllowed(auth)) {
    patch.drive_sync = false;
    if ("linkMode" in (body ?? {})) patch.link_mode = "local";
  }
  if (body?.linkMode !== undefined) {
    if (!MODES.includes(body.linkMode)) return NextResponse.json({ error: "bad_mode" }, { status: 400 });
    patch.link_mode = body.linkMode;
  }
  if (body?.folderFormat !== undefined) {
    if (body.folderFormat === null || body.folderFormat === "") {
      patch.folder_format = null;
      patch.folder_format_at = null;
    } else if (validFolderFormat(body.folderFormat)) {
      const prev = await loadStudioLocal(db, auth.ownerId);
      const f = body.folderFormat.trim();
      if (prev?.folder_format !== f) {
        patch.folder_format = f;
        patch.folder_format_at = now;
      }
    } else {
      return NextResponse.json({ error: "bad_format" }, { status: 400 });
    }
  }
  const { error } = await db.from("studio_local").upsert(patch, { onConflict: "owner_id" });
  if (error) return NextResponse.json({ error: missingTable(error) ? "migration_missing" : error.message }, { status: 500 });
  return NextResponse.json({ ok: true, settings: publicSettings(await loadStudioLocal(db, auth.ownerId)) });
}
