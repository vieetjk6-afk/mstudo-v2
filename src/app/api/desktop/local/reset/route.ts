import { NextResponse } from "next/server";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { resetMainDevice } from "@/lib/local-album";

export const dynamic = "force-dynamic";

/** "Làm lại": xoá tunnel + bỏ máy chính (đổi máy chứa ảnh). Chủ studio, web hoặc app. */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== "LAM LAI") return NextResponse.json({ error: "confirm_required" }, { status: 400 });
  await resetMainDevice(auth.ownerId);
  return NextResponse.json({ ok: true });
}
