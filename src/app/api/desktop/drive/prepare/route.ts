import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireDesktopOwner, studioDriveAllowed } from "@/lib/desktop/auth";
import { contractAlbumMode, ensureContractDriveTree, localContractTree, wireContractAlbums, type ContractForDrive } from "@/lib/studio-drive";
import { contractFolderName, contractLinkMode, loadStudioLocal } from "@/lib/local-album";
import { autoCreatesAlbum } from "@/lib/album-mode";
import { requestContractResync } from "@/lib/desktop/album-resync";
import { deliverContractIfReady } from "@/lib/contract-delivery";
import { contractBaseName } from "@/lib/desktop/contract-doc";

export const dynamic = "force-dynamic";

/**
 * Hợp đồng vừa lỗi Drive → nhớ lỗi vài phút, trả lại ngay mà không gọi Drive.
 * App desktop bản cũ (≤ 1.2.2) gọi lại prepare mỗi 10 giây cho hợp đồng lỗi —
 * một lỗi "File not found" từng lên 416 lượt — mỗi lượt vừa đọc database vừa
 * gọi Drive. Nhớ trong bộ nhớ của instance (không bền, nhưng instance ấm được
 * dùng lại nên chặn được gần hết); bấm tay (manual) thì bỏ qua để thử lại ngay.
 */
const FAIL_TTL_MS = 5 * 60 * 1000;
const recentFail = new Map<string, { at: number; error: string }>();

/**
 * Chuẩn bị đồng bộ Drive cho 1 hợp đồng ĐÃ KÝ:
 *  - Tạo cây thư mục trên Drive studio (idempotent) + đặt JPG Goc/File ChinhSua công khai.
 *  - Hợp đồng cũ: tạo album chọn ảnh + gallery giao khách và gắn vào hợp đồng.
 *    Hợp đồng mới không tự có album (`autoAlbum: false`) — studio tự chọn sau.
 *  - Trả sơ đồ cây { path, id, role, excluded } để client tạo thư mục local + upload.
 * Body: { contractId, resync?: boolean }. resync=true → đồng bộ lại ảnh 2 album
 * (gọi sau khi client tải xong ảnh vào JPG Goc / File ChinhSua).
 */
export async function POST(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const contractId = body?.contractId;
  if (!contractId) return NextResponse.json({ error: "missing_contract" }, { status: 400 });
  const failKey = `${auth.ownerId}:${contractId}`;
  const prevFail = recentFail.get(failKey);
  if (prevFail && !body?.manual && Date.now() - prevFail.at < FAIL_TTL_MS) {
    return NextResponse.json({ error: prevFail.error, cached: true }, { status: 502, headers: { "Retry-After": "300" } });
  }

  const db = createAdminClient();
  const { data: contract } = await db
    .from("studio_contracts")
    .select(
      "id, owner_id, code, title, client_name, client_phone, event_date, shoot_type, service_id, status, client_signed_at, drive_folder_id, drive_tree, drive_make_photo, drive_make_video, selection_album_id, gallery_album_id, drive_synced_at"
    )
    .eq("id", contractId)
    .maybeSingle();
  if (!contract || contract.owner_id !== auth.ownerId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Hợp đồng đã sẵn sàng mới tạo thư mục: khách đã ký HOẶC studio đã duyệt / đang
  // thực hiện / hoàn thành (khớp bộ lọc ?drive=1 của /api/desktop/contracts).
  const driveReady = !!contract.client_signed_at || ["approved", "in_progress", "post_production", "completed"].includes(contract.status || "");
  if (!driveReady) {
    return NextResponse.json({ error: "not_signed" }, { status: 409 });
  }

  const autoAlbum = autoCreatesAlbum(await contractAlbumMode(db, contract.id));

  // Album từ máy studio: studio TẮT đồng bộ Drive → chỉ trả cây thư mục để app
  // tạo trên máy (không tạo gì trên Drive, không tải lên). Album do app đăng ảnh
  // tạo ra (POST /api/desktop/local/publish). linkMode cho app biết hợp đồng nào
  // cần đăng ảnh từ máy.
  const local = await loadStudioLocal(db, auth.ownerId);
  // Gói Photographer Plus: không có Drive của studio → luôn như "tắt đồng bộ Drive",
  // album lấy ảnh thẳng từ máy.
  const driveOk = studioDriveAllowed(auth);
  const linkMode = !driveOk ? "local" : local ? await contractLinkMode(db, auth.ownerId, contract.id, local) : "drive";
  if ((!driveOk || (local && local.drive_sync === false)) && !contract.drive_folder_id) {
    const lt = await localContractTree(auth.ownerId, contract as ContractForDrive);
    if ("error" in lt) return NextResponse.json({ error: lt.error }, { status: 409 });
    return NextResponse.json({
      driveSync: false,
      autoAlbum,
      linkMode,
      folderId: null,
      folderName: await contractFolderName(db, auth.ownerId, contract),
      pathSegments: lt.pathSegments,
      tree: lt.tree,
      hasVideo: contract.drive_make_video === true,
      selectionAlbumId: contract.selection_album_id ?? null,
      galleryAlbumId: contract.gallery_album_id ?? null,
    });
  }

  // Lỗi Drive (thư mục mất, token hết hạn…) trả JSON rõ ràng cho desktop thay vì
  // ném 500 trần.
  let tree: Awaited<ReturnType<typeof ensureContractDriveTree>>;
  try {
    tree = await ensureContractDriveTree(auth.ownerId, contract as ContractForDrive);
  } catch (e) {
    const error = `drive_failed: ${e instanceof Error ? e.message : "unknown"}`;
    recentFail.set(failKey, { at: Date.now(), error });
    if (recentFail.size > 500) recentFail.delete(recentFail.keys().next().value as string);
    return NextResponse.json({ error }, { status: 502, headers: { "Retry-After": "300" } });
  }
  recentFail.delete(failKey);
  if ("error" in tree) return NextResponse.json({ error: tree.error }, { status: 409 });

  const albums = await wireContractAlbums(auth.ownerId, contract as ContractForDrive, tree.tree);

  // Hợp đồng đã hoàn thành mà album giao khách chưa có (ảnh chỉnh sửa lúc trước
  // còn trống): desktop vừa tải ảnh lên xong thì đây là lúc tạo album + báo khách.
  // Lượt wire ở trên VỪA giao khách (tạo album giao / chuyển album của hợp đồng
  // sang giao khách) thì báo khách luôn — trước đây lối này giao mà im lặng.
  // deliverContractIfReady chống trùng tin bằng lịch sử Zalo.
  if (contract.status === "completed" && albums.deliveryCreated) {
    await deliverContractIfReady(auth.ownerId, contract.id, { notifyExisting: true }).catch(() => undefined);
  } else if (contract.status === "completed" && !albums.galleryAlbumId && !albums.deliveredAlbumId) {
    const d = await deliverContractIfReady(auth.ownerId, contract.id);
    if (d.album) {
      const { data: fresh } = await db
        .from("studio_contracts")
        .select("gallery_album_id")
        .eq("id", contract.id)
        .maybeSingle();
      albums.galleryAlbumId = (fresh?.gallery_album_id as string | null) ?? albums.galleryAlbumId;
    }
  }

  // Đồng bộ lại ảnh album: gom — vừa đồng bộ chưa lâu thì chỉ ghi nợ, máy chủ
  // trả bù sau (xem src/lib/desktop/album-resync.ts). manual = studio bấm tay.
  let resync: "synced" | "deferred" | undefined;
  if (body?.resync) {
    const ids = [albums.selectionAlbumId, albums.galleryAlbumId].filter(Boolean) as string[];
    resync = await requestContractResync(
      db,
      body?.manual ? { id: contract.id, drive_synced_at: null } : (contract as { id: string; drive_synced_at?: string | null }),
      ids
    );
  }

  return NextResponse.json({
    folderId: tree.folderId,
    folderName: tree.pathSegments[tree.pathSegments.length - 1] || contractBaseName(contract as Parameters<typeof contractBaseName>[0]),
    driveSync: true,
    autoAlbum,
    linkMode,
    // Đường dẫn tương đối [Gốc, Loại dịch vụ, Thang N, Tên hợp đồng] để desktop
    // lồng thư mục local y hệt cấu trúc trên Drive.
    pathSegments: tree.pathSegments,
    tree: tree.tree,
    hasVideo: contract.drive_make_video === true,
    selectionAlbumId: albums.selectionAlbumId,
    galleryAlbumId: albums.galleryAlbumId,
    ...(resync ? { resync } : {}),
  });
}
