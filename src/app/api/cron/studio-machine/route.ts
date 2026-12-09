import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/system-runs";
import { checkOfflineMachines } from "@/lib/studio-machine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cron (vercel.json): máy chính chứa ảnh album của studio im quá số giờ studio
 * cài (trang MStudo Desktop) → báo chủ studio một lần cho đợt tắt đó. Khách mở
 * album lúc máy tắt thì đã báo ngay qua /api/a/[slug]/local-offline.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const kq = await checkOfflineMachines();
  return NextResponse.json(kq, { status: kq.ok ? 200 : 500 });
}

export const GET = withCronLog("studio-machine", run);
