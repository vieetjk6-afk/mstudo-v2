import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { MAX_SESSIONS, cleanSection, isFolderAlbum, loadStudioLocal, thumbUploadSessions, type ThumbTarget } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/**
 * Phiên tải ẢNH THU NHỎ dự phòng lên Drive mstudo (studio tắt đồng bộ Drive).
 * Body { contractId | albumId (album tạo từ thư mục), names: string[] (≤ 50),
 *        sections?: (string|null)[], roles?: ("selection"|"delivery")[] } → { sessions: (url|null)[] }.
 * sections/roles song song với names: ảnh thu nhỏ vào thư mục con của mục đó.
 * Chỉ máy chính; byte ảnh do app PUT thẳng lên Google.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  const names: string[] = Array.isArray(body?.names) ? body.names.filter((n: unknown) => typeof n === "string").slice(0, MAX_SESSIONS) : [];
  if ((!body?.contractId && !body?.albumId) || !names.length) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const db = createAdminClient();
  const st = await loadStudioLocal(db, auth.ownerId);
  if (!st?.device_id || st.device_id !== auth.deviceId) return NextResponse.json({ error: "not_main_device" }, { status: 409 });
  let target: ThumbTarget;
  if (body.albumId) {
    if (!(await isFolderAlbum(db, auth.ownerId, body.albumId))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    target = { albumId: body.albumId };
  } else {
    const { data: c } = await db.from("studio_contracts").select("id, owner_id").eq("id", body.contractId).maybeSingle();
    if (!c || c.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });
    target = { contractId: c.id };
  }
  try {
    const secs: unknown[] = Array.isArray(body.sections) ? body.sections : [];
    const roles: unknown[] = Array.isArray(body.roles) ? body.roles : [];
    const places = names.map((_, i) => {
      const section = cleanSection(secs[i]);
      return section ? { role: roles[i] === "delivery" ? ("delivery" as const) : ("selection" as const), section } : null;
    });
    const r = await thumbUploadSessions(auth.ownerId, target, names, places);
    if ("error" in r) return NextResponse.json(r, { status: 503 });
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "drive_failed" }, { status: 502 });
  }
}
