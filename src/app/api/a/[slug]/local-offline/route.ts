import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/rate-limit";
import { alertOffline, loadMachine } from "@/lib/studio-machine";
import { shouldAlertOffline } from "@/lib/studio-machine-core";

export const dynamic = "force-dynamic";

/**
 * Trang album khách thấy máy chủ ảnh của studio KHÔNG trả lời (album "từ máy
 * studio" đang lùi về ảnh dự phòng) → báo studio ngay, khỏi chờ cron. Public,
 * nhưng chỉ báo khi máy chính THẬT SỰ im (không gửi tình trạng quá 15 phút) và
 * mỗi đợt tắt một lần — gọi bừa không gây phiền.
 */
export async function POST(req: Request, props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const limited = limitByIp(req, `album-local-offline:${slug}`, 3, 60_000);
  if (limited) return limited;
  const db = createAdminClient();
  const { data: album } = await db.from("albums").select("id, owner_id, title, status").eq("slug", slug).maybeSingle();
  if (!album || album.status !== "published") return NextResponse.json({ ok: false });
  const { data: al } = await db.from("album_local").select("album_id").eq("album_id", album.id).maybeSingle();
  if (!al) return NextResponse.json({ ok: false });
  const { row } = await loadMachine(db, album.owner_id as string);
  if (!row || !shouldAlertOffline(row, Date.now(), true)) return NextResponse.json({ ok: true, alerted: false });
  const alerted = await alertOffline(row, album.title as string);
  return NextResponse.json({ ok: true, alerted });
}
