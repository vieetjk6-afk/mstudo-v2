import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIpDurable } from "@/lib/rate-limit";
import { deleteFromAdminDrive, uploadToAdminDrive } from "@/lib/mstudo-drive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Trần dung lượng nhạc nền (nhạc thiệp ~10MB) — chốt phía server để một edit_token
// không đẩy được file khổng lồ sang Drive admin, không chỉ dựa vào giới hạn bucket.
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

/**
 * Link Drive có PHÁT ĐƯỢC trong thẻ <audio> không — hỏi thử y như trình duyệt
 * (/api/file chuyển hướng thẳng tới đây). Hỏng thầm lặng từng xảy ra: quyền
 * "ai có link cũng xem" không đặt được → Google trả trang đăng nhập HTML; Google
 * bỏ qua Range → Safari iOS từ chối phát; trang cảnh báo quét virus… Khi đó file
 * trên Supabase đã bị xoá và thiệp mất nhạc. Giờ không chắc thì giữ Supabase.
 */
async function drivePlayable(id: string): Promise<boolean> {
  try {
    const r = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download`, {
      headers: { Range: "bytes=0-1023" },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const type = (r.headers.get("content-type") || "").toLowerCase();
    const corp = (r.headers.get("cross-origin-resource-policy") || "").toLowerCase();
    await r.body?.cancel().catch(() => {});
    if (r.status !== 206) return false; // không hỗ trợ tua → iOS không phát
    if (type.includes("text/html")) return false; // trang đăng nhập / cảnh báo
    if (corp === "same-origin" || corp === "same-site") return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Chuyển file nhạc vừa tải lên từ Supabase Storage sang Drive admin.
 *
 * Vì sao phải qua hai bước: nhạc nền tới 10MB, vượt trần body ~4.5MB của
 * serverless trên Vercel, nên client buộc phải tải THẲNG lên Storage bằng URL
 * ký sẵn (xem audio-upload-url). Trước đây file dừng luôn ở đó và chiếm dung
 * lượng Supabase vĩnh viễn. Giờ server đọc lại file, đẩy sang Drive rồi XOÁ bản
 * trên Supabase — tốn một lần egress ~5MB để khỏi tốn storage mãi mãi.
 *
 * Hỏng ở bất kỳ bước nào cũng không sao: file vẫn nằm nguyên trên Supabase và
 * client giữ URL cũ.
 */
export async function POST(req: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const limited = await limitByIpDurable(req, "thiep-audio-finalize", 30, 60_000);
  if (limited) return limited;

  const db = createAdminClient();
  const { data: inv } = await db
    .from("wedding_invitations")
    .select("id, owner_id")
    .eq("edit_token", params.token)
    .maybeSingle();
  if (!inv) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as { path?: string } | null;
  const path = (body?.path || "").trim();
  // Chốt path phải nằm trong thư mục của ĐÚNG thiệp này — nếu không, ai cầm một
  // edit_token bất kỳ cũng chuyển/xoá được file của thiệp khác.
  const prefix = `${inv.owner_id}/${inv.id}/`;
  if (!path.startsWith(prefix) || path.includes("..")) {
    return NextResponse.json({ error: "bad_path" }, { status: 400 });
  }

  const { data: blob, error: dlErr } = await db.storage.from("wedding-photos").download(path);
  if (dlErr || !blob) return NextResponse.json({ url: null, reason: "download_failed" });

  const buf = Buffer.from(await blob.arrayBuffer());
  if (buf.length > MAX_AUDIO_BYTES) {
    // Quá cỡ → dọn khỏi Storage rồi từ chối, không đẩy sang Drive.
    await db.storage.from("wedding-photos").remove([path]).catch(() => {});
    return NextResponse.json({ url: null, reason: "too_large" });
  }
  const name = path.split("/").pop() || "nhac.mp3";
  const id = await uploadToAdminDrive(buf, `thiep-${inv.id}-${name}`, blob.type || "audio/mpeg");
  if (!id) return NextResponse.json({ url: null, reason: "drive_unavailable" });
  if (!(await drivePlayable(id))) {
    // Drive không phát được → bỏ bản Drive, giữ nguyên file trên Supabase.
    await deleteFromAdminDrive(id).catch(() => false);
    return NextResponse.json({ url: null, reason: "drive_not_playable" });
  }
  const url = `/api/file?id=${id}`;

  // Đã sang Drive an toàn → thu hồi chỗ trên Supabase.
  await db.storage.from("wedding-photos").remove([path]);
  return NextResponse.json({ url });
}
