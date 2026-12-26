import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/system-runs";
import { cleanupAlbumPhotos } from "@/lib/album-photos";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Cron hằng ngày (vercel.json): dọn ảnh Thiết kế album trên Drive mstudo mà không album nào còn dùng. */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const kq = await cleanupAlbumPhotos(240_000);
  return NextResponse.json(kq, { status: kq.ok ? 200 : 500 });
}

export const GET = withCronLog("cleanup-album-photos", run);
