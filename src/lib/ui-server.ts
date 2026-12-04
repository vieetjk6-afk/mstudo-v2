import "server-only";
import { cache } from "react";
import { getSessionUser, getProfileById } from "@/lib/auth-guards";
import { effectivePlan, studioTier } from "@/lib/plans";
import { resolveUi, type UiState } from "@/lib/ui-version";

/**
 * Trạng thái giao diện cho người đang đăng nhập: khung mới khi tài khoản có khu
 * studio — CÙNG công thức `tier` với dashboard/layout.tsx (nhân viên → full; còn
 * lại theo gói, admin luôn có). Hai câu đọc đều cache theo lượt dựng trang.
 */
export const getUiState = cache(async (): Promise<UiState> => {
  const user = await getSessionUser();
  if (!user) return resolveUi(false);
  const profile = await getProfileById(user.id);
  if (!profile) return resolveUi(false);
  const tier = profile.studio_owner_id
    ? "full"
    : studioTier(effectivePlan(profile.plan, profile.plan_expires_at), profile.role === "admin");
  return resolveUi(tier !== "none");
});

/** Đang vẽ giao diện mới? — rút gọn cho page.tsx. */
export async function isUiV2(): Promise<boolean> {
  return (await getUiState()).active;
}

/** Trang khách (hợp đồng, album, cổng khách…) — luôn vẽ giao diện mới. */
export const customerUiV2 = cache(async (_ownerId?: string | null): Promise<boolean> => {
  void _ownerId;
  return true;
});
