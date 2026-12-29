import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner } from "@/lib/desktop/auth";
import { isDeliveryPhase } from "@/lib/album-phase";
import { effectivePlan, planAllowsWatermark } from "@/lib/plans";
import { listExtraAlbums } from "@/lib/contract-extra-albums";
import { quickSettingsPatch } from "@/lib/album-quick-settings";

export const dynamic = "force-dynamic";

/**
 * Cài đặt nhanh album ngay trong MStudo Desktop (cài đặt đầy đủ ở web:
 * /dashboard/albums/<id>?tab=settings).
 *
 *   GET  ?id=<album>          → { albums: [một album] }
 *   GET  ?contract=<hợp đồng> → { albums: [album chọn ảnh, album giao khách, …album thêm theo sự kiện (có `label`)] } (chưa có → [])
 *   POST { id, title?, selectionLimit?, download?, watermark?, watermarkText?,
 *          published?, password? } → chỉ ghi mục có gửi; password null = gỡ.
 *
 * Dùng service role nên MỌI truy vấn lọc theo chủ studio của máy.
 */
const COLS = "id, slug, title, status, phase, is_gallery, gallery_pinned, selection_limit, download_enabled, watermark_enabled, watermark_delivery, watermark_text, password_hash";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = ReturnType<typeof createAdminClient>;

async function loadAlbums(db: Db, ownerId: string, ids: string[]) {
  const { data, error } = await db.from("albums").select(COLS).eq("owner_id", ownerId).in("id", ids);
  if (error) throw new Error(error.message);
  return ids.flatMap((id) => (data ?? []).filter((a) => a.id === id));
}

async function ownerCaps(db: Db, ownerId: string) {
  const { data } = await db.from("profiles").select("plan, plan_expires_at, role, full_name").eq("id", ownerId).maybeSingle();
  return {
    canWatermark: planAllowsWatermark(effectivePlan(data?.plan, data?.plan_expires_at), data?.role === "admin"),
    studioName: (data?.full_name ?? "").trim() || "Studio",
  };
}

function view(a: Awaited<ReturnType<typeof loadAlbums>>[number], caps: Awaited<ReturnType<typeof ownerCaps>>) {
  const delivery = isDeliveryPhase(a);
  return {
    id: a.id,
    slug: a.slug,
    title: a.title,
    delivery,
    published: a.status === "published",
    selectionLimit: a.selection_limit || null,
    download: a.download_enabled !== false,
    canWatermark: caps.canWatermark,
    watermark: caps.canWatermark && !!(delivery ? a.watermark_delivery : a.watermark_enabled),
    watermarkText: a.watermark_text ?? caps.studioName,
    hasPassword: !!a.password_hash,
    // Album ghim ở trang chủ công khai: khách xem không cần mật khẩu.
    pinned: delivery && !!a.gallery_pinned,
  };
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const q = new URL(req.url).searchParams;
  const id = q.get("id");
  const contract = q.get("contract");
  if (!UUID.test(id || contract || "")) return json({ error: "bad_id" }, 400);
  const db = createAdminClient();
  let ids = id ? [id] : [];
  const labels = new Map<string, string>();
  if (!id) {
    const { data: c } = await db.from("studio_contracts").select("selection_album_id, gallery_album_id").eq("id", contract).eq("owner_id", auth.ownerId).maybeSingle();
    if (!c) return json({ error: "not_found" }, 404);
    const extra = await listExtraAlbums(db, contract as string);
    for (const x of extra.rows) labels.set(x.albumId, x.label);
    ids = [...new Set([c.selection_album_id, c.gallery_album_id, ...extra.rows.map((x) => x.albumId)].filter((x): x is string => !!x))];
    if (!ids.length) return json({ albums: [] });
  }
  try {
    const [rows, caps] = await Promise.all([loadAlbums(db, auth.ownerId, ids), ownerCaps(db, auth.ownerId)]);
    if (id && !rows.length) return json({ error: "not_found" }, 404);
    return json({ albums: rows.map((a) => ({ ...view(a, caps), label: labels.get(a.id) ?? null })) });
  } catch {
    return json({ error: "db_error" }, 500);
  }
}

export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.id !== "string" || !UUID.test(body.id)) return json({ error: "bad_request" }, 400);
  const db = createAdminClient();
  try {
    const [[album], caps] = await Promise.all([loadAlbums(db, auth.ownerId, [body.id]), ownerCaps(db, auth.ownerId)]);
    if (!album) return json({ error: "not_found" }, 404);
    const r = quickSettingsPatch(body, { delivery: isDeliveryPhase(album), canWatermark: caps.canWatermark });
    if ("error" in r) return json({ error: r.error }, r.error === "plan_watermark" ? 402 : 400);
    const row = {
      ...r.patch,
      ...(r.password === undefined ? {} : { password_hash: r.password === null ? null : await bcrypt.hash(r.password, 10) }),
    };
    if (Object.keys(row).length) {
      const { error } = await db.from("albums").update(row).eq("id", album.id).eq("owner_id", auth.ownerId);
      if (error) return json({ error: "db_error" }, 500);
    }
    return json({ album: view({ ...album, ...row }, caps) });
  } catch {
    return json({ error: "db_error" }, 500);
  }
}
