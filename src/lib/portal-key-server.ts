import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { keyDigits, portalKeyMatches } from "@/lib/portal-key";
import { durableAllowed, durableReached } from "@/lib/rate-limit";

/** Trần gõ SAI cho mỗi link hợp đồng, tính chung mọi IP và mọi route. */
const WRONG_MAX = 30;
const WRONG_WINDOW_MS = 15 * 60_000;

/**
 * Cổng SĐT / mã số của trang khách — MỌI route nhận `phone` phải đi qua đây.
 * Trả null = đúng; ngược lại là Response để trả thẳng (401 sai, 429 dò quá nhiều).
 *
 * Giới hạn theo IP ở từng route là không đủ: mỗi route một thùng đếm riêng nên
 * kẻ dò cộng dồn được, và đổi IP là đếm lại từ đầu. Ở đây đếm theo LINK, chỉ tính
 * lượt sai, và xem trần TRƯỚC khi so — chạm trần thì đoán đúng cũng không lộ ra.
 * Khách gõ đúng không tốn lượt nào.
 */
export async function portalGate(
  db: SupabaseClient,
  contract: { id: string; client_phone: string | null },
  input: string | null | undefined
): Promise<NextResponse | null> {
  const key = `c-sai:${contract.id}`;
  const [blocked, ok] = await Promise.all([durableReached(key, WRONG_MAX, WRONG_WINDOW_MS), checkPortalKey(db, contract, input)]);
  if (blocked) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  if (ok) return null;
  // Chưa gõ gì (trang tự hỏi lúc mở) thì không tính là đoán sai.
  if (keyDigits(input)) await durableAllowed(key, WRONG_MAX, WRONG_WINDOW_MS, true);
  return NextResponse.json({ error: "wrong_phone" }, { status: 401 });
}

/**
 * Kiểm tra mã khách gõ với một hợp đồng đã đọc (cần `id`, `client_phone`).
 *
 * Khớp SĐT thì xong ngay — đường quen thuộc không tốn thêm câu đọc nào. Chỉ khi
 * KHÔNG khớp mới đọc cột `client_passcode` riêng: database chưa chạy migration
 * ma_so_mo_hop_dong.sql thì câu này lỗi và ta coi như chưa đặt mã — không bao
 * giờ làm hỏng câu đọc hợp đồng chính.
 */
async function checkPortalKey(
  db: SupabaseClient,
  contract: { id: string; client_phone: string | null },
  input: string | null | undefined
): Promise<boolean> {
  if (!keyDigits(input)) return false;
  if (portalKeyMatches(input, contract.client_phone)) return true;
  const { data, error } = await db
    .from("studio_contracts")
    .select("client_passcode")
    .eq("id", contract.id)
    .maybeSingle();
  if (error || !data) return false;
  return portalKeyMatches(input, contract.client_phone, (data as { client_passcode?: string | null }).client_passcode);
}
