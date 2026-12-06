import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/system-runs";
import { cleanupLocalThumbs } from "@/lib/local-album";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Cron hằng tuần (vercel.json): dọn ảnh thu nhỏ "Album từ máy studio" trên Drive
 * mstudo của các hợp đồng đã xoá — chỉ xoá ảnh không album nào còn dùng (xem
 * cleanupLocalThumbs). Hết giờ thì dừng; tuần sau làm tiếp.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const kq = await cleanupLocalThumbs(240_000);
  return NextResponse.json(kq, { status: kq.ok ? 200 : 500 });
}

export const GET = withCronLog("cleanup-local-thumbs", run);
