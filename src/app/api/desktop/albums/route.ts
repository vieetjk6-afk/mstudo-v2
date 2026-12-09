import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";

export const dynamic = "force-dynamic";

/** Trang tối đa Supabase trả một lượt — đọc lần lượt tới khi hết. */
const PAGE = 1000;
/** Chặn trên số tên ảnh trả về (album bình thường vài trăm ảnh chọn). */
const MAX_NAMES = 20_000;
/** Album "khách chọn xong" trong bao nhiêu ngày gần nhất thì app còn báo. */
const DONE_DAYS = 30;

/**
 * Dữ liệu cho công cụ "Lọc ảnh theo tên" trong MStudo Desktop. Lọc chạy NGAY
 * TRÊN MÁY studio (chép file trong ổ cứng), máy chủ chỉ trả danh sách tên — rất
 * nhẹ, không đụng tới ảnh.
 *
 *   GET /api/desktop/albums          → album CHỌN ẢNH của studio (đang ở giai
 *       đoạn chọn — album đã chuyển sang giao khách thì không cần lọc nữa),
 *       mới cập nhật trước, tối đa 300.
 *   GET /api/desktop/albums?done=1   → album khách đã bấm "Chọn xong" (30 ngày)
 *       kèm contractId — app báo + gom ảnh cho thợ chỉnh.
 *   GET /api/desktop/albums?id=<id>  → tên các ảnh khách đã chọn trong album đó
 *       (không trùng, giữ thứ tự chọn).
 *
 * Giống trang Lọc ảnh trên web: chỉ album của CHÍNH tài khoản gắn với máy.
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const db = createAdminClient();
  const id = new URL(req.url).searchParams.get("id");

  // Khách đã bấm "Chọn xong" (albums.selection_done_at, 30 ngày gần nhất) — app
  // báo studio + gom ảnh khách chọn cho thợ chỉnh. Kèm hợp đồng gắn album để app
  // biết thư mục ảnh trên máy. Không lọc theo phase: album đã chuyển sang giao
  // khách vẫn cần gom. DB chưa có cột (chưa chạy migration) → danh sách rỗng.
  if (!id && new URL(req.url).searchParams.get("done") === "1") {
    const since = new Date(Date.now() - DONE_DAYS * 86_400_000).toISOString();
    const { data, error } = await db
      .from("albums")
      .select("id, title, selection_done_at")
      .eq("owner_id", auth.ownerId)
      .eq("is_gallery", false)
      .gte("selection_done_at", since)
      .order("selection_done_at", { ascending: false })
      .limit(100);
    if (error) return NextResponse.json({ albums: [] });
    const rows = (data ?? []) as { id: string; title: string | null; selection_done_at: string }[];
    const contractOf = new Map<string, string>();
    if (rows.length) {
      const { data: cs } = await db
        .from("studio_contracts")
        .select("id, selection_album_id")
        .eq("owner_id", auth.ownerId)
        .in("selection_album_id", rows.map((r) => r.id));
      for (const c of (cs ?? []) as { id: string; selection_album_id: string | null }[]) {
        if (c.selection_album_id) contractOf.set(c.selection_album_id, c.id);
      }
    }
    return NextResponse.json({
      albums: rows.map((r) => ({ id: r.id, title: r.title, doneAt: r.selection_done_at, contractId: contractOf.get(r.id) ?? null })),
    });
  }

  if (!id) {
    const { data, error } = await db
      .from("albums")
      .select("id, title, updated_at")
      .eq("owner_id", auth.ownerId)
      .eq("is_gallery", false)
      .eq("phase", "selection")
      .order("updated_at", { ascending: false })
      .limit(300);
    if (error) return NextResponse.json({ error: "db_error" }, { status: 500 });
    return NextResponse.json({ albums: data ?? [] });
  }

  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const { data: album } = await db.from("albums").select("id, title, owner_id").eq("id", id).maybeSingle();
  if (!album || album.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const names: string[] = [];
  const seen = new Set<string>();
  for (let from = 0; from < MAX_NAMES; from += PAGE) {
    const { data, error } = await db
      .from("selections")
      .select("photo_name")
      .eq("album_id", id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return NextResponse.json({ error: "db_error" }, { status: 500 });
    for (const r of data ?? []) {
      const n = typeof r.photo_name === "string" ? r.photo_name.trim() : "";
      if (n && !seen.has(n)) {
        seen.add(n);
        names.push(n);
      }
    }
    if ((data ?? []).length < PAGE) break;
  }
  return NextResponse.json({ album: { id: album.id, title: album.title }, names });
}
