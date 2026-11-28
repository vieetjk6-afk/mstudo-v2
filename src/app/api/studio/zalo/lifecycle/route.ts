import { NextResponse, type NextRequest } from "next/server";
import { requireStudio } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyPaymentZalo } from "@/lib/bank-apply";
import { canActOnContract } from "@/lib/studio-roles";
import { loadContractForActor } from "@/lib/contract-scope";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Bắn tin Zalo theo MỐC do thao tác trên web (không qua cron). Gọi sau khi
 * studio ghi một lần thu (màn hợp đồng, nút "Đã nhận" ở Tổng quan):
 *
 *  • `payment_received` — máy chủ tự xem lần thu đó làm hợp đồng đủ tiền chưa
 *    (→ "đã thanh toán đủ"), chưa đủ mà là đợt cọc (→ "đã nhận cọc").
 *  • `deposit_confirm` — tên cũ, trình duyệt còn giữ bản trước vẫn gọi được.
 *
 * autoNotify tự kiểm tra studio đã bật mốc + đã kết nối; nếu tắt thì bỏ qua.
 */
const ALLOWED = new Set(["payment_received", "deposit_confirm"]);

export async function POST(req: NextRequest) {
  const profile = await requireStudio("full");
  if (!profile) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const b = await req.json().catch(() => ({}));
  const contractId = typeof b.contractId === "string" ? b.contractId : "";
  const event = typeof b.event === "string" ? b.event : "";
  if (!contractId || !ALLOWED.has(event)) return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const db = createAdminClient();
  const c = await loadContractForActor<{ id: string; owner_id: string; assigned_to: string | null }>(
    db,
    contractId,
    "id, owner_id, assigned_to",
  );
  // Cùng hàng rào với màn hợp đồng: nhân viên chỉ HĐ được giao, quản lý chi nhánh
  // chỉ chi nhánh mình. Kế toán VẪN được gọi — nút "Đã thu" của họ dùng route này.
  if (!c || c.owner_id !== profile.id || !canActOnContract(profile, c)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Số tiền trong tin "đã nhận cọc" lấy từ KHOẢN THU VỪA GHI trên máy chủ, không
  // lấy từ request: trước đây ai gọi thẳng route cũng gửi được cho khách tin
  // "studio xác nhận đã nhận cọc 50.000.000đ" với số tuỳ ý, gửi lặp bao nhiêu lần
  // cũng được. Nay: phải có khoản thu ghi trong 15 phút qua, và mỗi khoản thu chỉ
  // báo khách một lần.
  const { data: last } = await db
    .from("contract_payments")
    .select("amount, created_at")
    .eq("contract_id", c.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const lastAt = last?.created_at ? new Date(last.created_at as string).getTime() : 0;
  if (!lastAt || Date.now() - lastAt > 15 * 60_000) {
    return NextResponse.json({ ok: false, sent: null, reason: "no_recent_payment" });
  }
  const { data: already } = await db
    .from("zalo_messages")
    .select("id")
    .eq("owner_id", c.owner_id)
    .eq("contract_id", c.id)
    .eq("kind", "deposit_confirm")
    .eq("status", "sent")
    .gte("created_at", new Date(lastAt).toISOString())
    .limit(1);
  const amount = Number(last?.amount) > 0 ? Number(last?.amount) : 0;
  // Đã báo cọc cho khoản thu này rồi thì thôi phần "cọc"; phần "đã thanh toán đủ"
  // vẫn được xét (notifyPaymentZalo tự chống gửi lặp cho mốc đó).
  const isDeposit = !already?.length && (event === "deposit_confirm" || b.isDeposit === true);
  const sent = await notifyPaymentZalo(db, c.owner_id, c.id, { amount, isDeposit });
  return NextResponse.json({ ok: !!sent, sent });
}
