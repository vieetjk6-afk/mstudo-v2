import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner, studioDriveAllowed } from "@/lib/desktop/auth";
import { getStudioHost } from "@/lib/studio-site";
import { adminDriveConnected } from "@/lib/mstudo-drive";
import { LOCAL_PORT, loadStudioLocal, missingTable, publicSettings, tunnelConfigured } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/**
 * Trạng thái "Album từ máy studio" cho app desktop và trang cài đặt web:
 * cài đặt studio (không kèm bí mật), máy này có phải máy chính không, và các
 * hợp đồng đặt riêng kiểu link.
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const db = createAdminClient();
  const probe = await db.from("studio_local").select("owner_id").eq("owner_id", auth.ownerId).maybeSingle();
  const migrated = !(probe.error && missingTable(probe.error));
  const row = migrated ? await loadStudioLocal(db, auth.ownerId) : null;
  const { data: overrides } = migrated
    ? await db.from("contract_local").select("contract_id, link_mode").eq("owner_id", auth.ownerId).not("link_mode", "is", null).limit(2000)
    : { data: [] };
  // Gói Photographer Plus: không có Drive của studio → đồng bộ Drive tắt, mọi hợp
  // đồng dùng link máy studio (app khoá công tắc Drive khi driveAllowed = false).
  const driveAllowed = studioDriveAllowed(auth);
  const settings = publicSettings(row);
  return NextResponse.json({
    migrated,
    tunnelConfigured: tunnelConfigured(),
    thumbDrive: await adminDriveConnected().catch(() => false),
    port: LOCAL_PORT,
    // Tên miền gửi khách của studio (riêng / tên miền phụ); null = dùng địa chỉ mstudo.
    studioHost: await getStudioHost(db, auth.ownerId).catch(() => null),
    settings: driveAllowed ? settings : { ...settings, driveSync: false, linkMode: "local" },
    driveAllowed,
    isMain: !!row?.device_id && row.device_id === auth.deviceId,
    overrides: driveAllowed ? overrides ?? [] : [],
  });
}
