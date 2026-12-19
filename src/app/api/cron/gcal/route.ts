import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/system-runs";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { reconcileGCal } from "@/lib/gcal-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const TIME_BUDGET_MS = 270_000;

/**
 * Cron (vercel.json): mỗi đêm, với MỌI studio đã nối Google Lịch, bù những
 * hợp đồng/mốc đã chốt mà chưa lên Google và gỡ những cái đã huỷ — bất kể chúng
 * được tạo/sửa bằng đường nào (xem reconcileGCal). Chỉ đụng mục còn thiếu nên
 * studio đã đủ lịch thì gần như không tốn lượt gọi Google nào.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const deadline = Date.now() + TIME_BUDGET_MS;
  const db = createAdminClient();
  const owners = await fetchAllRows<{ id: string }>((a, b) =>
    db.from("profiles").select("id").not("google_refresh_token", "is", null).order("id").range(a, b),
  );

  let studios = 0, contracts = 0, events = 0, removed = 0, failed = 0, broken = 0;
  let done = true;
  for (const o of owners) {
    if (Date.now() > deadline) { done = false; break; }
    try {
      const r = await reconcileGCal(o.id, { onlyMissing: true, deadline });
      studios++;
      contracts += r.contracts;
      events += r.events;
      removed += r.removed;
      failed += r.failed;
      if (!r.done) done = false;
    } catch {
      // Token bị thu hồi / Google từ chối ở MỘT studio không được chặn các studio khác.
      broken++;
    }
  }
  return NextResponse.json({ ok: true, studios, contracts, events, removed, failed, broken, done });
}

export const GET = withCronLog("gcal", run);
