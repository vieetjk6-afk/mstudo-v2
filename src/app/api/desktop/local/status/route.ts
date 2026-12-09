import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { loadMachine, machineView, noteBackOnline } from "@/lib/studio-machine";
import { cleanStatus } from "@/lib/studio-machine-core";

export const dynamic = "force-dynamic";

/**
 * TÌNH TRẠNG MÁY STUDIO (máy chính chứa ảnh album).
 *   GET   → tình trạng cho trang MStudo Desktop trên web (bật / tắt, tunnel, lần
 *           đồng bộ Drive cuối, ổ đĩa, file chờ) + cài đặt báo máy tắt.
 *   POST  → app desktop trên MÁY CHÍNH gửi tình trạng mỗi 5 phút. Máy khác gửi
 *           thì bỏ qua (chỉ máy chính phục vụ ảnh album).
 *   PATCH { alertHours } → báo chủ studio khi máy tắt quá N giờ (0 = không báo).
 * Thiếu migration may_studio_trang_thai.sql → GET trả migrated:false, POST bỏ qua.
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { row, migrated } = await loadMachine(createAdminClient(), auth.ownerId);
  return NextResponse.json(machineView(row, migrated));
}

export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.via !== "device") return NextResponse.json({ error: "device_only" }, { status: 403 });
  const db = createAdminClient();
  const { row, migrated } = await loadMachine(db, auth.ownerId);
  if (!migrated || !row) return NextResponse.json({ ok: false, reason: migrated ? "no_main" : "not_migrated" });
  if (row.device_id !== auth.deviceId) return NextResponse.json({ ok: false, reason: "not_main" });
  const status = cleanStatus(await req.json().catch(() => ({})));
  const { error } = await db
    .from("studio_local")
    .update({ status, status_at: new Date().toISOString(), offline_alerted_at: null })
    .eq("owner_id", auth.ownerId);
  if (error) return NextResponse.json({ ok: false, reason: "db_error" }, { status: 500 });
  await noteBackOnline(row).catch(() => {});
  return NextResponse.json({ ok: true, alertHours: row.offline_alert_hours ?? 2 });
}

export async function PATCH(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = (await req.json().catch(() => ({}))) as { alertHours?: unknown };
  const h = Math.floor(Number(body.alertHours));
  if (!Number.isFinite(h) || h < 0 || h > 168) return NextResponse.json({ error: "bad_hours" }, { status: 400 });
  const db = createAdminClient();
  const { data, error } = await db.from("studio_local").update({ offline_alert_hours: h }).eq("owner_id", auth.ownerId).select("owner_id");
  if (error) return NextResponse.json({ error: "not_migrated" }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "no_main" }, { status: 404 });
  return NextResponse.json({ ok: true, alertHours: h });
}
