import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

/**
 * Đọc MỘT hợp đồng kèm `branch_id` để route service-role tự kiểm
 * `canActOnContract` (nhân viên chỉ HĐ được giao, quản lý chi nhánh chỉ chi nhánh
 * mình). `branch_id` chỉ có sau migrations/studio_branches.sql — DB chưa chạy thì
 * đọc lại không có cột đó (canActOnContract khi ấy coi như không có chi nhánh).
 *
 * Vì sao cần: trang /dashboard/studio/contracts/[id] chặn người không có quyền
 * mở hợp đồng, nhưng route API gọi thẳng bằng id thì không qua trang đó — mỗi
 * route ghi bằng service role phải tự đặt lại hàng rào.
 */
export async function loadContractForActor<T extends Record<string, unknown>>(
  db: Db,
  contractId: string,
  cols: string,
): Promise<(T & { branch_id?: string | null }) | null> {
  const withBranch = await db.from("studio_contracts").select(`${cols}, branch_id`).eq("id", contractId).maybeSingle();
  if (!withBranch.error) return (withBranch.data as unknown as (T & { branch_id?: string | null }) | null) ?? null;
  const plain = await db.from("studio_contracts").select(cols).eq("id", contractId).maybeSingle();
  return (plain.data as unknown as T | null) ?? null;
}
