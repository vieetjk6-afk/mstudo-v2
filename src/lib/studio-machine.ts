import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushToOwner } from "@/lib/push";
import { isOnline, offlineFor, shouldAlertOffline, type MachineStatus } from "@/lib/studio-machine-core";

/**
 * TÌNH TRẠNG MÁY STUDIO (máy chính chứa ảnh, xem album_may_studio.sql +
 * may_studio_trang_thai.sql): web hiện máy đang bật / tắt, và báo chủ studio khi
 * máy tắt quá lâu — MỘT lần mỗi đợt tắt (offline_alerted_at), xoá khi máy bật lại.
 */

export type MachineRow = {
  owner_id: string;
  device_id: string | null;
  device_name: string | null;
  hostname: string | null;
  status: MachineStatus | null;
  status_at: string | null;
  offline_alert_hours: number | null;
  offline_alerted_at: string | null;
};
const COLS = "owner_id, device_id, device_name, hostname, status, status_at, offline_alert_hours, offline_alerted_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadMachine(db: any, ownerId: string): Promise<{ row: MachineRow | null; migrated: boolean }> {
  const { data, error } = await db.from("studio_local").select(COLS).eq("owner_id", ownerId).maybeSingle();
  if (error) return { row: null, migrated: false };
  return { row: (data as MachineRow) ?? null, migrated: true };
}

/** Phần gửi ra trang web của chủ studio. */
export function machineView(row: MachineRow | null, migrated: boolean, now = Date.now()) {
  return {
    migrated,
    configured: !!row?.device_id,
    deviceName: row?.device_name || null,
    hostname: row?.hostname || null,
    online: isOnline(row?.status_at, now),
    statusAt: row?.status_at || null,
    status: row?.status || null,
    alertHours: row?.offline_alert_hours ?? 2,
  };
}

/**
 * Báo chủ studio máy tắt (thông báo trong app + push). Ghi offline_alerted_at có
 * điều kiện "đang null" → hai lượt chạy cùng lúc (cron + khách mở album) chỉ báo một lần.
 */
export async function alertOffline(row: MachineRow, albumTitle?: string | null, now = Date.now()): Promise<boolean> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("studio_local")
    .update({ offline_alerted_at: new Date(now).toISOString() })
    .eq("owner_id", row.owner_id)
    .is("offline_alerted_at", null)
    .select("owner_id");
  if (error || !data?.length) return false;
  const name = row.device_name || "máy chính";
  const lau = row.status_at ? offlineFor(now - Date.parse(row.status_at)) : "";
  const msg = albumTitle
    ? `Máy chủ ảnh của studio (${name}) đang tắt${lau ? ` (${lau})` : ""} — khách đang mở album “${albumTitle}” chỉ xem được ảnh dự phòng. Bật máy và mở MStudo Desktop.`
    : `Máy chủ ảnh của studio (${name}) đã tắt ${lau} — album lấy ảnh từ máy đang dùng ảnh dự phòng. Bật máy và mở MStudo Desktop.`;
  await db.from("studio_notifications").insert({ owner_id: row.owner_id, contract_id: null, kind: "info", message: msg });
  await sendPushToOwner(row.owner_id, { title: "Máy chủ ảnh studio đang tắt", body: msg, url: "/dashboard/studio/desktop", tag: "studio-machine" }).catch(() => {});
  return true;
}

/** Máy bật lại sau khi đã báo tắt → báo một dòng cho yên tâm. */
export async function noteBackOnline(row: MachineRow, now = Date.now()): Promise<void> {
  if (!row.offline_alerted_at) return;
  const db = createAdminClient();
  const lau = row.status_at ? offlineFor(now - Date.parse(row.status_at)) : "";
  await db.from("studio_notifications").insert({
    owner_id: row.owner_id, contract_id: null, kind: "info",
    message: `Máy chủ ảnh của studio (${row.device_name || "máy chính"}) đã hoạt động lại${lau ? ` sau ${lau}` : ""}.`,
  });
}

/** Cron: mọi máy chính im quá số giờ studio cài → báo. */
export async function checkOfflineMachines(now = Date.now()): Promise<{ ok: boolean; checked: number; alerted: number; error?: string }> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("studio_local")
    .select(COLS)
    .not("device_id", "is", null)
    .not("status_at", "is", null)
    .is("offline_alerted_at", null)
    .gt("offline_alert_hours", 0)
    .lt("status_at", new Date(now - 3_600_000).toISOString())
    .limit(2000);
  if (error) return { ok: true, checked: 0, alerted: 0, error: "not_migrated" };
  let alerted = 0;
  for (const row of (data ?? []) as MachineRow[]) {
    if (shouldAlertOffline(row, now) && (await alertOffline(row, null, now))) alerted++;
  }
  return { ok: true, checked: (data ?? []).length, alerted };
}
