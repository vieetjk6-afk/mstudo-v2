import "server-only";
import { cache } from "react";
import { resolveUi, type UiState } from "@/lib/ui-version";

/**
 * Trạng thái giao diện cho người đang đăng nhập. Giao diện cũ đã bỏ nên luôn là
 * khung mới; giữ hàm để các page.tsx / layout không phải đổi chữ ký.
 */
export const getUiState = cache(async (): Promise<UiState> => resolveUi());

/** Đang vẽ giao diện mới? — luôn đúng. */
export async function isUiV2(): Promise<boolean> {
  return true;
}

/** Trang khách (hợp đồng, album, cổng khách…) — luôn vẽ giao diện mới. */
export const customerUiV2 = cache(async (_ownerId?: string | null): Promise<boolean> => {
  void _ownerId;
  return true;
});
