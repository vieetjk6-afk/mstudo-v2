import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner, studioDriveAllowed } from "@/lib/desktop/auth";
import { CONTRACT_DRIVE_COLS, contractAlbumMode, ensureContractDriveTree, insertContractAlbum, wireContractAlbums, type ContractForDrive } from "@/lib/studio-drive";
import { autoCreatesAlbum } from "@/lib/album-mode";
import { revalidateAlbumData } from "@/lib/album-data-cache";
import { cleanLocalId, cleanPending, cleanSection, isFolderAlbum, loadStudioLocal, publishFallback, publishFolderAlbum, publishLocal, type PublishFile } from "@/lib/local-album";

export const dynamic = "force-dynamic";
/** Sau khi trả lời app còn chuyển ảnh thu nhỏ về đúng mục (moveThumbs, tối đa 200 giây). */
export const maxDuration = 300;

/** Album lớn nhất nhận một lượt (album cưới vài nghìn ảnh). */
const MAX_FILES = 20_000;

/**
 * App desktop (máy chính) đăng danh sách ảnh của MỘT hợp đồng:
 * Body { contractId, files: [{ local_id, role: "selection"|"delivery", name, thumb_id?, section? }] }
 * (section = thư mục con trên máy → mục riêng trong album, chỉ với ảnh lấy từ máy)
 * — hoặc { albumId, files } cho album tạo từ thư mục (không hợp đồng).
 * `create: true` (studio bấm "Đăng ảnh"): hợp đồng chưa có album thì tạo
 * ngay. Thiếu cờ này (app tự đăng định kỳ) thì hợp đồng mới KHÔNG được tạo album,
 * ảnh nằm ở `waiting` cho tới khi studio tự bấm.
 * `thumbRoles`: vai dùng thư mục riêng trên máy → album lấy ảnh từ máy, kèm ảnh
 * thu nhỏ (thumb_id) trên Drive mstudo làm dự phòng, kể cả khi bật đồng bộ Drive.
 * `pending`: đăng dần — app gửi ảnh đã xong trong lúc còn chuẩn bị tiếp, kèm số
 * ảnh còn lại (số, hoặc { selection, delivery }) để trang khách báo "đang tải thêm".
 * Trả các album + khoá ký link để máy chủ ảnh trên máy phục vụ đúng album.
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const body = await req.json().catch(() => ({}));
  if ((!body?.contractId && !body?.albumId) || !Array.isArray(body?.files)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (body.files.length > MAX_FILES) return NextResponse.json({ error: "too_many_files" }, { status: 413 });

  const files: PublishFile[] = [];
  const seen = new Set<string>();
  for (const f of body.files as Record<string, unknown>[]) {
    const lid = cleanLocalId(f?.local_id);
    const role = f?.role === "delivery" ? "delivery" : f?.role === "selection" ? "selection" : null;
    const name = typeof f?.name === "string" ? f.name.slice(0, 255) : "";
    if (!lid || !role || !name || seen.has(lid)) continue;
    seen.add(lid);
    const thumb = typeof f?.thumb_id === "string" && /^[a-zA-Z0-9_-]{10,}$/.test(f.thumb_id) ? f.thumb_id : null;
    files.push({ local_id: lid, role, name, thumb_id: thumb, section: thumb ? cleanSection(f?.section) : null });
  }

  // Đăng dần: số ảnh app còn đang chuẩn bị (số, hoặc { selection, delivery } cho hợp đồng).
  const pending = cleanPending(body.pending);
  const db = createAdminClient();
  const stRow = await loadStudioLocal(db, auth.ownerId);
  if (!stRow?.device_id || stRow.device_id !== auth.deviceId) return NextResponse.json({ error: "not_main_device" }, { status: 409 });
  // Gói Photographer Plus: không có Drive của studio → album lấy ảnh từ máy (ảnh thu nhỏ dự phòng).
  const st = studioDriveAllowed(auth) ? stRow : { ...stRow, drive_sync: false };
  if (body.albumId) {
    if (!(await isFolderAlbum(db, auth.ownerId, body.albumId))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    try {
      const r = await publishFolderAlbum(auth.ownerId, body.albumId, files, st, pending);
      if ("error" in r) return NextResponse.json(r, { status: r.error === "album_gone" ? 404 : 409 });
      for (const a of r.albums) revalidateAlbumData(a.id);
      return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "publish_failed" }, { status: 500 });
    }
  }
  const COLS = "id, owner_id, code, title, client_name, client_phone, event_date, drive_folder_id, selection_album_id, gallery_album_id";
  const load = async () => (await db.from("studio_contracts").select(COLS).eq("id", body.contractId).maybeSingle()).data;
  let contract = await load();
  if (!contract || contract.owner_id !== auth.ownerId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Vai studio chọn thư mục riêng: ảnh lấy thẳng từ máy (không qua Drive studio).
  const thumbRoles = (Array.isArray(body.thumbRoles) ? body.thumbRoles : []).filter((r: unknown): r is "selection" | "delivery" => r === "selection" || r === "delivery");

  if (body.create === true && publishFallback(st, contract) === "drive") {
    const has = (r: "selection" | "delivery") => !thumbRoles.includes(r) && files.some((f) => f.role === r);
    // Album giao khách khi ĐÃ có album chọn ảnh = chuyển chính album đó sang giao
    // (đổi giai đoạn của khách) — để luồng trạng thái hợp đồng làm, không làm ở đây.
    const phases = [
      ...(has("selection") && !contract.selection_album_id ? (["selection"] as const) : []),
      ...(has("delivery") && !contract.gallery_album_id && !contract.selection_album_id ? (["delivery"] as const) : []),
    ];
    if (phases.length) {
      const { data: full } = await db.from("studio_contracts").select(CONTRACT_DRIVE_COLS).eq("id", contract.id).maybeSingle();
      const tree = full ? await ensureContractDriveTree(auth.ownerId, full as ContractForDrive) : { error: "not_found" };
      if ("error" in tree) {
        return NextResponse.json({ error: tree.error === "not_connected" ? "drive_not_connected" : tree.error }, { status: 409 });
      }
      await wireContractAlbums(auth.ownerId, full as ContractForDrive, tree.tree, { phases: [...phases], force: true });
      contract = (await load()) ?? contract;
    }
  }

  const label = [contract.code, contract.client_name].filter(Boolean).join(" · ") || contract.title || "Hợp đồng";
  try {
    const r = await publishLocal(auth.ownerId, contract, files, st, (role) =>
      insertContractAlbum(db, auth.ownerId, {
        title: role === "selection" ? `Chọn ảnh · ${label}` : `Giao khách · ${label}`,
        phase: role,
        isGallery: role === "delivery",
        clientName: contract.client_name,
        clientPhone: contract.client_phone,
        eventDate: contract.event_date,
      }),
      { thumbRoles, pending, create: body.create === true, autoAlbum: autoCreatesAlbum(await contractAlbumMode(db, contract.id)) }
    );
    if ("error" in r) return NextResponse.json(r, { status: 409 });
    for (const a of r.albums) revalidateAlbumData(a.id);
    return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "publish_failed" }, { status: 500 });
  }
}
