import { NextResponse } from "next/server";
import { requireStudio } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  addContractAlbumLink,
  albumModeReadiness,
  CONTRACT_DRIVE_COLS,
  ensureContractDriveTree,
  ensureLinkGalleryAlbum,
  ensureManualContractAlbum,
  isLocalPhotoAlbum,
  wireContractAlbums,
  type ContractForDrive,
} from "@/lib/studio-drive";
import { extractFileId, extractFolderId } from "@/lib/drive";
import { addExtraAlbum, EXTRA_ERROR, listExtraAlbums, removeExtraAlbum } from "@/lib/contract-extra-albums";
import { deliverContractIfReady } from "@/lib/contract-delivery";
import { isDeliveryPhase } from "@/lib/album-phase";
import { isMissingColumn } from "@/lib/missing-column";
import { contractKind, kindHasPhotoWork } from "@/lib/contract-kind";
import { logAction } from "@/lib/audit-log";
import { isBranchScopedRole } from "@/lib/studio-roles";
import {
  isDesktopReady,
  normalizeAlbumMode,
  readinessHints,
  type AlbumMode,
} from "@/lib/album-mode";

export const dynamic = "force-dynamic";
// Dán link = thêm nguồn + đồng bộ ảnh từ Drive ngay — cần thêm thời gian.
export const maxDuration = 60;

/**
 * Album của hợp đồng theo CHẾ ĐỘ ALBUM (@/lib/album-mode) — tab Sản phẩm.
 *
 *   GET  ?contractId=…  → { mode, readiness, album }
 *   POST { contractId, action: "set_mode", mode: "desktop" | "manual" }
 *   POST { contractId, action: "create_album" }        (thư mục hợp đồng trên Drive / album trống)
 *   POST { contractId, action: "add_link", stage, url } (dán link Drive; chưa có album thì tạo)
 *   POST { contractId, action: "deliver" }              (chuyển album sang giao khách)
 *   POST { contractId, action: "extra_add", label, url? | albumId? }  (thêm album cho sự kiện khác)
 *   POST { contractId, action: "extra_remove", albumId } (gỡ album thêm; album vẫn còn)
 *
 * Quyền: cùng luật đổi trạng thái hợp đồng (/api/studio/contract-status) — chủ
 * studio và nhân viên; nhân viên thường chỉ hợp đồng được giao, quản lý chi
 * nhánh chỉ hợp đồng chi nhánh mình; kế toán không sửa. Ghi bằng service role
 * SAU khi đã kiểm quyền, nên nhân viên cũng dán link được dù RLS album chỉ cho chủ.
 */

type Ctx = NonNullable<Awaited<ReturnType<typeof requireStudio>>>;

async function loadContract(profile: Ctx, contractId: string | null | undefined, write: boolean) {
  if (!contractId) return { error: NextResponse.json({ error: "bad_request" }, { status: 400 }) } as const;
  if (write && profile.actingRole === "accountant") {
    return { error: NextResponse.json({ error: "forbidden" }, { status: 403 }) } as const;
  }
  const db = createAdminClient();
  // "*": album_mode / branch_id chỉ có sau migration — nêu tên cột chưa có là 400.
  const { data: c } = await db.from("studio_contracts").select("*").eq("id", contractId).maybeSingle();
  if (!c || c.owner_id !== profile.id) return { error: NextResponse.json({ error: "not_found" }, { status: 404 }) } as const;
  if (profile.actingRole === "staff" && c.assigned_to !== profile.actingUserId) {
    return { error: NextResponse.json({ error: "forbidden" }, { status: 403 }) } as const;
  }
  if (isBranchScopedRole(profile.actingRole as string)) {
    const mine = (profile.actingBranchId as string | null) ?? null;
    if (!mine || c.branch_id !== mine) return { error: NextResponse.json({ error: "forbidden" }, { status: 403 }) } as const;
  }
  return { db, contract: c as Record<string, unknown> & { id: string; owner_id: string } } as const;
}

async function albumInfo(db: ReturnType<typeof createAdminClient>, ownerId: string, albumId: string | null) {
  if (!albumId) return null;
  const { data: al } = await db
    .from("albums")
    .select("id, title, slug, phase, is_gallery, status")
    .eq("id", albumId)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (!al) return null;
  const { data: srcRows } = await db
    .from("album_sources")
    .select("id, name, drive_url, stage, kind")
    .eq("album_id", albumId)
    .order("position");
  const sources = (srcRows ?? []) as { id: string; name: string; drive_url: string; stage: string | null; kind: string }[];
  const { count: photoCount } = await db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", albumId);
  const delIds = sources.filter((s) => s.stage === "delivery").map((s) => s.id);
  let deliveryPhotos = 0;
  if (delIds.length) {
    const { count } = await db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", albumId).in("source_id", delIds);
    deliveryPhotos = count ?? 0;
  }
  return {
    id: al.id as string,
    title: al.title as string,
    slug: al.slug as string,
    status: al.status as string,
    phase: isDeliveryPhase(al) ? "delivery" : "selection",
    photoCount: photoCount ?? 0,
    deliveryPhotos,
    // Ảnh lấy thẳng từ máy studio (MStudo Desktop) → không dán link vào album này được.
    local: await isLocalPhotoAlbum(db, albumId),
    sources: sources.map((s) => ({ id: s.id, name: s.name, url: s.drive_url, stage: s.stage === "delivery" ? "delivery" : "selection" })),
  };
}

async function snapshot(profile: Ctx, db: ReturnType<typeof createAdminClient>, contractId: string) {
  const { data: c } = await db.from("studio_contracts").select("*").eq("id", contractId).maybeSingle();
  const [readiness, extra, { data: events }] = await Promise.all([
    albumModeReadiness(profile.id as string, profile.studioTier === "full"),
    listExtraAlbums(db, contractId),
    db.from("studio_events").select("title").eq("contract_id", contractId).eq("owner_id", profile.id).order("event_date"),
  ]);
  const extras = await Promise.all(
    extra.rows.map(async (x) => {
      const a = await albumInfo(db, profile.id as string, x.albumId);
      return a ? { ...a, label: x.label } : null;
    })
  );
  return {
    /** Album thêm cho sự kiện khác; extrasReady = false khi chưa chạy migration. */
    extras: extras.filter((x) => !!x),
    extrasReady: extra.ready,
    /** Tên các sự kiện của hợp đồng — gợi ý khi đặt tên album thêm. */
    events: [...new Set([c?.event_label as string | null, ...(events ?? []).map((e) => e.title as string)].map((x) => (x ?? "").trim()).filter(Boolean))],
    mode: normalizeAlbumMode(c?.album_mode),
    // Cột chưa có (chưa chạy migration) → màn hợp đồng ẩn nút đổi chế độ.
    migrated: !!c && "album_mode" in c,
    status: (c?.status as string | null) ?? null,
    readiness: { ...readiness, ready: isDesktopReady(readiness), hints: readinessHints(readiness) },
    selectionAlbumId: (c?.selection_album_id as string | null) ?? null,
    galleryAlbumId: (c?.gallery_album_id as string | null) ?? null,
    album: await albumInfo(db, profile.id as string, (c?.selection_album_id as string | null) ?? null),
    /** Album giao khách riêng (nếu có). */
    gallery: await albumInfo(db, profile.id as string, (c?.gallery_album_id as string | null) ?? null),
  };
}

export async function GET(req: Request) {
  const profile = await requireStudio("plus");
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("contractId");
  const r = await loadContract(profile, id, false);
  if ("error" in r) return r.error;
  return NextResponse.json(await snapshot(profile, r.db, r.contract.id));
}

export async function POST(req: Request) {
  const profile = await requireStudio("plus");
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    contractId?: string;
    action?: string;
    mode?: string;
    stage?: string;
    url?: string;
    label?: string;
    albumId?: string;
  };
  const r = await loadContract(profile, body.contractId, true);
  if ("error" in r) return r.error;
  const { db, contract } = r;
  const ownerId = profile.id as string;
  const mode = normalizeAlbumMode(contract.album_mode);
  const noPhotoWork = "Hợp đồng makeup / thuê đồ không có album ảnh.";

  // ── Đổi chế độ album ───────────────────────────────────────────────────
  if (body.action === "set_mode") {
    const wanted = normalizeAlbumMode(body.mode);
    if (!wanted) return NextResponse.json({ error: "bad_request" }, { status: 400 });
    if (wanted === "desktop") {
      const ready = await albumModeReadiness(ownerId, profile.studioTier === "full");
      if (!isDesktopReady(ready)) {
        return NextResponse.json(
          { error: "Chưa dùng được thư mục hợp đồng: " + readinessHints(ready).map((h) => h.text).join(" "), hints: readinessHints(ready) },
          { status: 409 }
        );
      }
    }
    if (wanted !== mode) {
      const { error } = await db.from("studio_contracts").update({ album_mode: wanted satisfies AlbumMode }).eq("id", contract.id);
      if (error) {
        const msg = isMissingColumn(error, "album_mode")
          ? "Database chưa có cột chế độ album — chạy supabase/migrations/che_do_album_hop_dong.sql (hoặc cap-nhat.sql) rồi thử lại."
          : error.message;
        return NextResponse.json({ error: msg }, { status: 500 });
      }
      await logAction(db, {
        ownerId,
        actorId: profile.actingUserId as string,
        action: "contract.album_mode",
        entity: "contract",
        entityId: contract.id,
        summary: `Đổi chế độ album ${mode ?? "mặc định cũ"} → ${wanted}`,
        before: { album_mode: mode },
        after: { album_mode: wanted },
      });
    }
    return NextResponse.json({ ok: true, ...(await snapshot(profile, db, contract.id)) });
  }

  // ── Tạo album cho hợp đồng ──────────────────────────────────────────────
  // Nhập link riêng: album trống. Còn lại: album chọn ảnh từ thư mục hợp đồng trên Drive.
  if (body.action === "create_album" && mode !== "manual") {
    if (!kindHasPhotoWork(contractKind(contract.shoot_type as never))) return NextResponse.json({ error: noPhotoWork }, { status: 400 });
    if (!contract.selection_album_id) {
      const { data: full } = await db.from("studio_contracts").select(CONTRACT_DRIVE_COLS).eq("id", contract.id).maybeSingle();
      try {
        const tree = full ? await ensureContractDriveTree(ownerId, full as ContractForDrive) : { error: "not_found" };
        if ("error" in tree) {
          const msg = tree.error === "not_connected" ? "Chưa kết nối Google Drive của studio." : `Không mở được thư mục hợp đồng: ${tree.error}`;
          return NextResponse.json({ error: msg }, { status: 409 });
        }
        const w = await wireContractAlbums(ownerId, full as ContractForDrive, tree.tree, { phases: ["selection"] });
        if (!w.selectionAlbumId) return NextResponse.json({ error: "Không tạo được album từ thư mục hợp đồng." }, { status: 400 });
      } catch (e) {
        return NextResponse.json({ error: `Google Drive đang lỗi: ${e instanceof Error ? e.message : "thử lại sau"}` }, { status: 502 });
      }
    }
    return NextResponse.json({ ok: true, created: !contract.selection_album_id, ...(await snapshot(profile, db, contract.id)) });
  }
  if (body.action === "create_album") {
    const e = await ensureManualContractAlbum(ownerId, contract.id);
    if (!e.albumId) {
      const msg = e.error === "no_photo_work" ? noPhotoWork : `Không tạo được album: ${e.error ?? "không rõ lỗi"}`;
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    return NextResponse.json({ ok: true, created: e.created, ...(await snapshot(profile, db, contract.id)) });
  }

  // ── Dán link Drive (ảnh chọn / ảnh hoàn thiện) ─────────────────────────
  if (body.action === "add_link") {
    const stage = body.stage === "delivery" ? "delivery" : "selection";
    let albumId = (contract.selection_album_id as string | null) ?? null;
    // Kiểm link TRƯỚC khi tạo album: dán nhầm link không để lại album rỗng.
    if (!extractFolderId(body.url ?? "") && !extractFileId(body.url ?? "")) {
      return NextResponse.json({ error: "Link không phải link Google Drive (thư mục hoặc ảnh)." }, { status: 400 });
    }
    // Album chọn ảnh lấy từ máy studio không nhận link → link ảnh hoàn thiện vào album giao khách riêng.
    const separate = stage === "delivery" && !!albumId && (await isLocalPhotoAlbum(db, albumId));
    if (!albumId || separate) {
      const e = separate ? await ensureLinkGalleryAlbum(ownerId, contract.id) : await ensureManualContractAlbum(ownerId, contract.id);
      albumId = e.albumId;
      if (!albumId) {
        const msg = e.error === "no_photo_work" ? noPhotoWork : `Không tạo được album: ${e.error ?? "không rõ lỗi"}`;
        return NextResponse.json({ error: msg }, { status: 400 });
      }
    }
    const a = await addContractAlbumLink(ownerId, albumId, body.url ?? "", stage);
    if (!a.ok) {
      const msg = a.error === "bad_link" ? "Link không phải link Google Drive (thư mục hoặc ảnh)."
        : a.error === "local_album" ? "Album này lấy ảnh thẳng từ máy studio, không dán link vào được. Thêm ảnh vào thư mục trên máy, app MStudo Desktop tự đăng lại." : a.error;
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    // Link ảnh hoàn thiện của hợp đồng ĐÃ hoàn thành → giao khách luôn (cùng
    // album, báo khách một lần). Chưa hoàn thành thì để studio tự bấm chuyển.
    let delivered = false;
    if (stage === "delivery" && contract.status === "completed") {
      const d = await deliverContractIfReady(ownerId, contract.id, { notifyExisting: true }).catch(() => null);
      delivered = !!d?.album;
    }
    return NextResponse.json({
      ok: true,
      added: a.added,
      total: a.total,
      errors: a.errors,
      delivered,
      ...(await snapshot(profile, db, contract.id)),
    });
  }

  // ── Album thêm cho sự kiện khác (đính hôn + đám cưới = hai album) ───────
  if (body.action === "extra_add") {
    const url = (body.url ?? "").trim();
    if (!body.albumId && !extractFolderId(url) && !extractFileId(url)) {
      return NextResponse.json({ error: "Link không phải link Google Drive (thư mục hoặc ảnh)." }, { status: 400 });
    }
    const x = await addExtraAlbum(db, ownerId, contract.id, { label: body.label ?? "", albumId: body.albumId || undefined });
    if ("error" in x) return NextResponse.json({ error: EXTRA_ERROR[x.error] ?? x.error }, { status: 400 });
    const a = body.albumId ? null : await addContractAlbumLink(ownerId, x.albumId, url, "selection");
    // Album đã tạo mà link chưa vào: vẫn trả danh sách mới để studio thấy album và dán lại.
    const sync = a ? (a.ok ? { total: a.total, errors: a.errors } : { total: 0, errors: [`chưa thêm được link: ${a.error}`] }) : {};
    return NextResponse.json({ ok: true, ...sync, ...(await snapshot(profile, db, contract.id)) });
  }
  if (body.action === "extra_remove") {
    const ok = !!body.albumId && (await removeExtraAlbum(db, ownerId, contract.id, body.albumId));
    if (!ok) return NextResponse.json({ error: EXTRA_ERROR.not_found }, { status: 404 });
    return NextResponse.json({ ok: true, ...(await snapshot(profile, db, contract.id)) });
  }

  // ── Chuyển album sang giao khách ───────────────────────────────────────
  if (body.action === "deliver") {
    const d = await deliverContractIfReady(ownerId, contract.id, { force: true, notifyExisting: true });
    if (!d.album) {
      const msg =
        d.reason === "manual_no_link"
          ? "Dán link ảnh hoàn thiện trước khi chuyển sang giao khách."
          : d.reason === "waiting"
            ? "Thư mục ảnh hoàn thiện còn trống."
            : d.reason === "no_album"
              ? "Hợp đồng chưa có album — dán link ảnh hoặc chọn thư mục trước."
              : `Chưa chuyển được sang giao khách${d.reason ? ` (${d.reason})` : ""}.`;
      return NextResponse.json({ error: msg, reason: d.reason ?? null }, { status: 400 });
    }
    return NextResponse.json({ ok: true, delivered: true, noPhotos: !!d.noPhotos, ...(await snapshot(profile, db, contract.id)) });
  }

  return NextResponse.json({ error: "bad_request" }, { status: 400 });
}
