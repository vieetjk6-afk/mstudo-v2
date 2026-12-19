import { NextResponse } from "next/server";
import { requireStudio } from "@/lib/auth-guards";
import { reconcileGCal } from "@/lib/gcal-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Dừng sớm hơn trần để luôn trả được kết quả thay vì chết giữa chừng.
const TIME_BUDGET_MS = 260_000;

/**
 * Đẩy lịch đã có lên Google Lịch (logic ở reconcileGCal, lib/gcal-sync.ts).
 *
 *   POST                → đẩy lại TẤT CẢ (nút "Đồng bộ toàn bộ lịch cũ") — sửa
 *                         luôn giờ/tiêu đề của sự kiện đã có.
 *   POST ?missing=1     → chỉ bù mục CHƯA có trên Google (màn Lịch tự gọi khi mở).
 *
 * Dùng requireStudio chứ không requireUser: nhân viên/quản lý đăng nhập thì
 * Google Lịch là của CHỦ studio — dùng id của chính họ là "chưa kết nối" mãi.
 * An toàn khi gọi nhiều lần: bản ghi đã có gcal_event_id thì cập nhật đúng sự
 * kiện đó chứ không tạo trùng.
 */
export async function POST(req: Request) {
  const studio = await requireStudio("booking");
  if (!studio) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const onlyMissing = new URL(req.url).searchParams.get("missing") === "1";

  try {
    const r = await reconcileGCal(studio.id as string, { onlyMissing, deadline: Date.now() + TIME_BUDGET_MS });
    if (r.notConnected && r.contracts === 0 && r.events === 0) {
      return NextResponse.json({ ok: false, reason: "chưa kết nối Google Lịch" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ ok: false, reason: (e as Error)?.message || String(e) }, { status: 500 });
  }
}
