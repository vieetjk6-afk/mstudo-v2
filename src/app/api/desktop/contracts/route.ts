import { NextResponse, after } from "next/server";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { flushPendingResyncs } from "@/lib/desktop/album-resync";

export const dynamic = "force-dynamic";

const STATUSES = new Set(["draft", "sent", "approved", "in_progress", "post_production", "completed", "cancelled"]);

/**
 * Danh sách hợp đồng cho MStudo Desktop.
 *   GET /api/desktop/contracts?since=ISO      → hợp đồng ĐÃ KÝ thay đổi sau `since`
 *   GET /api/desktop/contracts?signed=0       → gồm cả hợp đồng chưa ký
 *   GET /api/desktop/contracts?drive=1        → hợp đồng ĐÃ SẴN SÀNG tạo thư mục:
 *       khách đã ký HOẶC studio đã duyệt/đang thực hiện/hoàn thành (khớp điều kiện
 *       tạo cây thư mục ở /api/desktop/drive/prepare — nếu chỉ lọc "đã ký" thì hợp
 *       đồng studio tự duyệt (không cần khách e-ký) sẽ không được tạo thư mục).
 *   GET /api/desktop/contracts?status=in_progress,post_production → lọc theo
 *       trạng thái (vòng theo dõi nhanh của desktop chỉ quét hợp đồng đang làm để
 *       đồng bộ ảnh gần như tức thì mà không phải quét toàn bộ)
 *   GET /api/desktop/contracts?drive=1&since=ISO → TĂNG DẦN cho desktop: chỉ
 *       hợp đồng đổi sau `since` (không lọc "sẵn sàng"), mỗi dòng kèm `eligible`
 *       — false thì desktop bỏ khỏi danh sách đã nhớ (vừa huỷ, chuyển sang nhập
 *       link riêng…). Trước đây desktop tải lại TOÀN BỘ danh sách 10 phút một
 *       lần (vài trăm hợp đồng × 144 lượt/ngày).
 * Danh sách Drive kèm `tree_key` mỗi dòng: mã băm các trường quyết định cây thư
 * mục / album — desktop chỉ gọi lại prepare khi mã này đổi, không phải mỗi lần
 * updated_at đổi (thêm ghi chú, thu tiền… cũng đổi updated_at).
 * Trả kèm `now` để client lưu làm mốc lần-đồng-bộ-cuối (tải bù khi mở app).
 */

const BASE_COLS = "id, code, title, client_name, client_phone, status, event_date, client_signed_at, studio_signed_at, created_at, updated_at";
// Các trường mà kết quả /api/desktop/drive/prepare phụ thuộc: tên thư mục hợp
// đồng (mã, tên/SĐT khách), loại dịch vụ + tháng, trạng thái (tạo album chọn /
// giao), cây Drive và album đã gắn.
const TREE_COLS = "shoot_type, service_id, drive_folder_id, drive_make_photo, drive_make_video, selection_album_id, gallery_album_id";
const TREE_FIELDS = [
  "code", "client_name", "client_phone", "event_date", "status", "shoot_type", "service_id",
  "drive_folder_id", "drive_make_photo", "drive_make_video", "selection_album_id", "gallery_album_id",
] as const;
const DRIVE_STATUSES = new Set(["approved", "in_progress", "post_production", "completed"]);

function treeKey(c: Record<string, unknown>): string {
  return createHash("sha1").update(JSON.stringify(TREE_FIELDS.map((f) => c[f] ?? null))).digest("base64url").slice(0, 12);
}

// Supabase trả tối đa 1000 dòng mỗi lượt (`range(0, 9999)` KHÔNG nâng được trần
// đó) — studio nhiều hợp đồng mà chỉ lấy một lượt là lần đồng bộ đầu bỏ sót hợp
// đồng cũ vĩnh viễn. Lật từng trang.
const PAGE = 1000;
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const url = new URL(req.url);
  const since = url.searchParams.get("since");
  const driveReady = url.searchParams.get("drive") === "1";
  const signedOnly = url.searchParams.get("signed") !== "0";
  const statuses = (url.searchParams.get("status") || "").split(",").filter((s) => STATUSES.has(s));
  const status = statuses.length > 0;
  // Mốc trả về cho client lấy TRƯỚC khi truy vấn (lùi 5 giây cho lệch đồng hồ):
  // lấy sau thì hợp đồng ghi vào giữa lúc truy vấn chạy có updated_at < now mà
  // không nằm trong kết quả → client lưu mốc rồi không bao giờ tải nó nữa.
  const now = new Date(Date.now() - 5000).toISOString();
  const incremental = driveReady && !!since;

  const page = (from: number) => {
    let q = createAdminClient()
      .from("studio_contracts")
      .select(driveReady ? `${BASE_COLS}, ${TREE_COLS}` : BASE_COLS)
      .eq("owner_id", auth.ownerId)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (driveReady && incremental) {
      // Tăng dần: lấy mọi hợp đồng đổi sau `since`, tự đánh dấu eligible bên dưới.
    } else if (driveReady) {
      // Sẵn sàng tạo thư mục: khách đã ký HOẶC đã duyệt/đang thực hiện/hậu kỳ/hoàn
      // thành — khớp điều kiện ở /api/desktop/drive/prepare. Hợp đồng đã huỷ thì
      // thôi, dù khách từng ký.
      q = q
        .or("client_signed_at.not.is.null,status.in.(approved,in_progress,post_production,completed)")
        .neq("status", "cancelled");
    } else if (signedOnly) {
      q = q.not("client_signed_at", "is", null);
    }
    if (status) q = q.in("status", statuses);
    if (since) q = q.gt("updated_at", since);
    return q;
  };

  let contracts: { id: string; [k: string]: unknown }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    contracts.push(...((data ?? []) as unknown as typeof contracts));
    if (!data || data.length < PAGE) break;
  }
  // Danh sách để ĐỒNG BỘ DRIVE (?drive=1, vòng theo dõi ?status=…): bỏ hợp đồng
  // "Nhập link ảnh riêng" — chúng cố ý không có thư mục, gọi prepare chỉ nhận 409.
  // Truy vấn riêng cột album_mode: chưa chạy migration thì bỏ qua bước lọc.
  if ((driveReady || status) && contracts.length) {
    const { data: manual, error: mErr } = await createAdminClient()
      .from("studio_contracts")
      .select("id")
      .eq("owner_id", auth.ownerId)
      .eq("album_mode", "manual");
    const skip = new Set(!mErr && manual?.length ? manual.map((r) => r.id as string) : []);
    if (incremental) {
      contracts = contracts.map((c) => ({
        ...c,
        eligible:
          !skip.has(c.id) &&
          c.status !== "cancelled" &&
          (!!c.client_signed_at || DRIVE_STATUSES.has((c.status as string) || "")),
      }));
    } else if (skip.size) {
      contracts = contracts.filter((c) => !skip.has(c.id));
    }
  }
  if (driveReady) {
    contracts = contracts.map((c) => {
      const out: Record<string, unknown> = { ...c, tree_key: treeKey(c), has_album: !!(c.selection_album_id || c.gallery_album_id) };
      // Cột chỉ dùng để băm — không gửi về desktop cho nhẹ.
      for (const f of TREE_COLS.split(", ")) delete out[f];
      return out as typeof c;
    });
    // Trả nợ đồng bộ album (desktop xin đồng bộ khi vừa đồng bộ xong — xem
    // album-resync.ts). Chạy SAU khi trả lời, không làm desktop chờ.
    const ownerId = auth.ownerId;
    after(() => flushPendingResyncs(ownerId).catch(() => undefined));
  }
  return NextResponse.json({ contracts, now, ...(incremental ? { incremental: true } : {}) });
}
