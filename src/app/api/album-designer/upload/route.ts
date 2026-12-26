import { NextResponse } from "next/server";
import { requireStudio } from "@/lib/auth-guards";
import { MAX_PHOTO_BYTES, MAX_UPLOAD_BATCH, albumUploadSessions, type UploadAsk } from "@/lib/album-photos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Mở phiên tải ảnh từ máy lên Drive mstudo cho Thiết kế album.
 * Body { files: [{ name, type, size }] } → { sessions: (url | null)[] } đúng thứ tự.
 * Trình duyệt PUT thẳng ảnh vào url; Google trả { id }.
 */
export async function POST(req: Request) {
  const profile = await requireStudio();
  if (!profile) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { files?: unknown } | null;
  const files = Array.isArray(body?.files) ? (body.files as UploadAsk[]) : [];
  const valid = files.length > 0 && files.length <= MAX_UPLOAD_BATCH && files.every((f) =>
    f && typeof f.name === "string" && /^image\/(jpeg|png|webp|heic|heif|avif|gif|bmp|tiff)$/.test(f.type)
    && Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_PHOTO_BYTES);
  if (!valid) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const r = await albumUploadSessions(profile.id, files, req.headers.get("origin") || new URL(req.url).origin);
    return NextResponse.json(r, { status: "error" in r ? 409 : 200 });
  } catch (e) {
    console.error("[album-photos] không mở được phiên tải lên:", (e as Error)?.message || e);
    return NextResponse.json({ error: "drive_failed" }, { status: 502 });
  }
}
