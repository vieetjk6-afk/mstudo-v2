import "server-only";
import { createHash } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStudio } from "@/lib/auth-guards";
import { effectivePlan, studioTier, type Plan } from "@/lib/plans";

/** Số máy hoạt động tối đa cho mỗi tài khoản studio. */
export const DEVICE_LIMIT = 2;

/** Ghi lại `desktop_devices.last_sync_at` nhiều nhất mỗi ngần này. */
const GHI_MOC_SAU_MS = 10 * 60_000;

export const hashDeviceToken = (t: string) => createHash("sha256").update(t).digest("hex");

export type DesktopAuth =
  | { ok: true; ownerId: string; via: "session" | "device"; deviceId?: string }
  | { ok: false; status: number; error: string };

type KetQuaThietBi =
  | { ok: true; ownerId: string; deviceId: string; lastSyncAt: number }
  | { ok: false; status: number; error: string };

/**
 * Nhớ kết quả xác thực token thiết bị trong bộ nhớ ~1 phút. Desktop gọi API
 * nhiều lượt mỗi phút (và máy bị từ chối từng hỏi lại mỗi 10 giây suốt ngày
 * đêm: ~12.000 lượt/ngày × 2 truy vấn) — mà câu trả lời gần như không bao giờ
 * đổi. Đổi lại: thu hồi máy / hết gói có thể trễ tới 1 phút trên instance KHÁC
 * (instance xử lý lệnh thu hồi thì quên ngay, xem quenXacThucThietBi).
 */
const NHO_MS = 60_000;
const NHO_TOI_DA = 500;
const nho = new Map<string, { kq: KetQuaThietBi; den: number }>();

/** Xoá phần nhớ xác thực — gọi sau khi thu hồi thiết bị. */
export function quenXacThucThietBi(): void {
  nho.clear();
}

async function xacThucThietBi(tokenHash: string): Promise<KetQuaThietBi> {
  const daNho = nho.get(tokenHash);
  if (daNho && Date.now() < daNho.den) return daNho.kq;

  const db = createAdminClient();
  // MỘT truy vấn (nhúng profiles qua khoá ngoại owner_id) thay cho hai.
  const { data: dev, error } = await db
    .from("desktop_devices")
    .select("id, owner_id, revoked_at, last_sync_at, owner:profiles(plan, plan_expires_at, role, is_active)")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  // Lỗi tạm (mạng, Supabase) → không nhớ, để lượt sau hỏi lại.
  if (error) return { ok: false, status: 503, error: "auth_unavailable" };

  let kq: KetQuaThietBi;
  const owner = (Array.isArray(dev?.owner) ? dev?.owner[0] : dev?.owner) as
    | { plan: string | null; plan_expires_at: string | null; role: string | null; is_active: boolean | null }
    | null
    | undefined;
  if (!dev || dev.revoked_at) kq = { ok: false, status: 401, error: "device_revoked" };
  else if (!owner?.is_active) kq = { ok: false, status: 403, error: "inactive" };
  else if (studioTier(effectivePlan(owner.plan as Plan | null, owner.plan_expires_at), owner.role === "admin") !== "full") {
    kq = { ok: false, status: 402, error: "plan_expired" };
  } else {
    kq = {
      ok: true,
      ownerId: dev.owner_id as string,
      deviceId: dev.id as string,
      lastSyncAt: dev.last_sync_at ? Date.parse(dev.last_sync_at as string) : 0,
    };
  }
  if (nho.size >= NHO_TOI_DA) nho.clear();
  nho.set(tokenHash, { kq, den: Date.now() + NHO_MS });
  return kq;
}

/**
 * Xác thực cho các API MStudo Desktop. Chấp nhận:
 *  - Token thiết bị (Authorization: Bearer msd_xxx) — client Windows đã đăng ký;
 *  - Phiên đăng nhập web của CHỦ studio (owner/admin, không phải nhân viên).
 * Gói Studio hết hạn → từ chối với "plan_expired" (hợp đồng & đồng bộ bị khóa).
 */
export async function requireDesktopOwner(req: Request): Promise<DesktopAuth> {
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(msd_[A-Za-z0-9]+)$/);
  if (m) {
    const kq = await xacThucThietBi(hashDeviceToken(m[1]));
    if (!kq.ok) return kq;
    // Desktop gọi ~100 lượt/giờ; ghi mốc mỗi lượt là ~2.400 lần UPDATE mỗi ngày
    // mỗi máy chỉ để màn "Thiết bị" hiện "đồng bộ lúc…". 10 phút là đủ chính xác.
    if (!(Date.now() - kq.lastSyncAt < GHI_MOC_SAU_MS)) {
      kq.lastSyncAt = Date.now(); // ghi vào phần nhớ luôn → lượt sau không ghi lại
      await createAdminClient().from("desktop_devices").update({ last_sync_at: new Date().toISOString() }).eq("id", kq.deviceId);
    }
    return { ok: true, ownerId: kq.ownerId, via: "device", deviceId: kq.deviceId };
  }
  const ctx = await requireStudio("full");
  if (!ctx) return { ok: false, status: 403, error: "forbidden" };
  if (ctx.isStaff || (ctx.actingRole !== "owner" && ctx.actingRole !== "admin")) {
    return { ok: false, status: 403, error: "owner_only" };
  }
  return { ok: true, ownerId: ctx.id as string, via: "session" };
}
