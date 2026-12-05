import { NextResponse } from "next/server";
import { ghiTrinhDuyet } from "@/lib/luu-luong";
import { rateLimit } from "@/lib/rate-limit";
import { kiemSoDem } from "@/lib/luu-luong-rules";

export const dynamic = "force-dynamic";

/**
 * Nhận số byte trình duyệt đã đọc thẳng từ Supabase (@/lib/supabase/client) để
 * cộng vào ước tính egress của tháng (bảng system_usage). Không cần đăng nhập —
 * trang khách cũng đọc Supabase — nên có trần mỗi lần gửi và giới hạn tần suất
 * theo IP; tệ nhất ai đó chỉ làm số ước tính cao lên. Luôn trả 204.
 */
export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";
  const xong = new NextResponse(null, { status: 204 });
  if (!rateLimit(`usage-egress:${ip}`, 20, 60_000)) return xong;
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > 512) return xong;
    raw = JSON.parse(text);
  } catch {
    return xong;
  }
  const so = kiemSoDem(raw);
  if (!so) return xong;
  // Gom vào bộ đếm máy chủ, xả chung theo nhịp của nó (@/lib/luu-luong) —
  // không gọi usage_add cho từng lần trình duyệt gửi.
  ghiTrinhDuyet(so.bytes, so.requests);
  return xong;
}
