import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { MAX_SESSIONS, loadStudioLocal, thumbUploadSessions } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/**
 * Phiên tải ẢNH THU NHỎ dự phòng lên Drive mstudo (studio tắt đồng bộ Drive).
 * Body { contractId, names: string[] (≤ 50) } → { sessions: (url|null)[] }.
 * Chỉ máy chính; byte ảnh do app PUT thẳng lên Google.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  const names: string[] = Array.isArray(body?.names) ? body.names.filter((n: unknown) => typeof n === "string").slice(0, MAX_SESSIONS) : [];
  if (!body?.contractId || !names.length) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const db = createAdminClient();
  const st = await loadStudioLocal(db, auth.ownerId);
  if (!st?.device_id || st.device_id !== auth.deviceId) return NextResponse.json({ error: "not_main_device" }, { status: 409 });
  const { data: c } = await db.from("studio_contracts").select("id, owner_id").eq("id", body.contractId).maybeSingle();
  if (!c || c.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const r = await thumbUploadSessions(auth.ownerId, c.id, names);
    if ("error" in r) return NextResponse.json(r, { status: 503 });
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "drive_failed" }, { status: 502 });
  }
}
