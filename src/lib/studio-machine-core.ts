/**
 * TÌNH TRẠNG MÁY STUDIO — phần tính toán thuần (không đụng DB, chạy được trong
 * test). Máy chính gửi tình trạng mỗi 5 phút; im quá ONLINE_MS coi như tắt.
 */

/** Máy chính gửi tình trạng mỗi 5 phút — quá 12 phút không thấy là máy tắt / mất mạng. */
export const ONLINE_MS = 12 * 60_000;
/** Khách mở album lúc máy im quá ngần này → báo studio ngay (không chờ đủ số giờ cài). */
export const VIEWER_ALERT_MS = 15 * 60_000;

export type MachineStatus = {
  version: string | null;
  /** Đường hầm Cloudflare (ảnh album ra Internet): connected | down | off */
  tunnel: "connected" | "down" | "off";
  served: number;
  uptimeS: number;
  albums: number;
  /** Lần đồng bộ Drive cuối (ISO) */
  syncAt: string | null;
  /** File đang chờ tải lên / tải về (rớt mạng, hẹn giờ…) */
  queue: number;
  diskFree: number | null;
  diskTotal: number | null;
};

const num = (v: unknown, max = Number.MAX_SAFE_INTEGER) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0;
};

/** Làm sạch tình trạng app gửi lên (chỉ giữ trường đã biết, đúng kiểu, có trần). */
export function cleanStatus(body: unknown): MachineStatus {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const ver = typeof b.version === "string" && /^[0-9A-Za-z.+-]{1,20}$/.test(b.version) ? b.version : null;
  const tunnel = b.tunnel === "connected" || b.tunnel === "down" ? b.tunnel : "off";
  const t = typeof b.syncAt === "string" ? Date.parse(b.syncAt) : NaN;
  const disk = num(b.diskTotal) > 0 ? { diskFree: Math.min(num(b.diskFree), num(b.diskTotal)), diskTotal: num(b.diskTotal) } : { diskFree: null, diskTotal: null };
  return {
    version: ver,
    tunnel,
    served: num(b.served, 1e12),
    uptimeS: num(b.uptimeS, 10 * 365 * 86400),
    albums: num(b.albums, 1e6),
    syncAt: Number.isFinite(t) ? new Date(t).toISOString() : null,
    queue: num(b.queue, 1e7),
    ...disk,
  };
}

export const isOnline = (statusAt: string | null | undefined, now: number) => {
  const t = statusAt ? Date.parse(statusAt) : NaN;
  return Number.isFinite(t) && now - t < ONLINE_MS;
};

/**
 * Có nên báo "máy tắt" không. Chỉ báo khi máy từng gửi tình trạng (app mới), báo
 * đang bật, chưa báo cho đợt tắt này, và máy im quá `hours` giờ — hoặc (khách
 * đang mở album) quá VIEWER_ALERT_MS.
 */
export function shouldAlertOffline(
  row: { status_at: string | null; offline_alerted_at: string | null; offline_alert_hours: number | null; device_id: string | null },
  now: number,
  viewer = false
): boolean {
  if (!row.device_id || !row.status_at || row.offline_alerted_at) return false;
  const hours = Number(row.offline_alert_hours ?? 2);
  if (!(hours > 0)) return false;
  const since = now - Date.parse(row.status_at);
  if (!Number.isFinite(since)) return false;
  return since >= (viewer ? VIEWER_ALERT_MS : hours * 3_600_000);
}

/** "3 giờ 20 phút" — khoảng máy đã tắt. */
export function offlineFor(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} phút`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} giờ${m % 60 ? ` ${m % 60} phút` : ""}`;
  return `${Math.floor(h / 24)} ngày`;
}
