import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { registerMainDevice } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/**
 * Chọn MÁY NÀY làm máy chính chứa ảnh → tạo Cloudflare Tunnel cho studio và trả
 * token chạy cloudflared + khoá ký link ảnh. Chỉ gọi được từ app desktop (token
 * thiết bị); máy khác đã là máy chính → 409 (đổi máy = "Làm lại").
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (auth.via !== "device" || !auth.deviceId) return NextResponse.json({ error: "device_only" }, { status: 403 });
  const db = createAdminClient();
  const { data: dev } = await db.from("desktop_devices").select("name").eq("id", auth.deviceId).maybeSingle();
  try {
    const r = await registerMainDevice(auth.ownerId, auth.deviceId, (dev?.name as string) || "Máy studio");
    if (!r.ok) return NextResponse.json({ error: r.error, deviceName: r.deviceName ?? null }, { status: r.status });
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "register_failed" }, { status: 502 });
  }
}
