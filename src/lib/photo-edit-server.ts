/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * YÊU CẦU SỬA ẢNH — phía máy chủ (đọc / tạo / đổi trạng thái).
 *
 * Luật nằm ở @/lib/photo-edit (thuần, có kiểm thử); file này chỉ nói chuyện
 * với DB và báo cho studio. Dùng chung cho route khách (theo slug album) và
 * route studio (theo id album) — cả hai đã tự kiểm quyền trước khi gọi vào.
 */

import { sendPushToOwner } from "@/lib/push";
import {
  ghiChuSuaTiep,
  idFileSua,
  kiemMarks,
  lamSachGhiChu,
  MO_TOI_DA_MOI_ALBUM,
  sauKhiKhach,
  sauKhiStudio,
  type EditRequest,
  type EditRequestStudio,
  type EditStatus,
  type HanhDongKhach,
  type HanhDongStudio,
} from "@/lib/photo-edit";

const COT = "id, photo_id, marks, note, status, after_drive_file_id, studio_reply, created_at, updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mọi yêu cầu của một album, mới nhất trước. */
export async function dsYeuCau(db: any, albumId: string): Promise<EditRequest[]> {
  const { data, error } = await db.from("photo_edit_requests").select(COT).eq("album_id", albumId).order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(`doc_yeu_cau_that_bai: ${error.message}`);
  return (data ?? []) as EditRequest[];
}

/** Như dsYeuCau, kèm tên + file Drive của ảnh (cho màn studio). */
export async function dsYeuCauStudio(db: any, albumId: string): Promise<EditRequestStudio[]> {
  const { data, error } = await db
    .from("photo_edit_requests")
    .select(`${COT}, photo:photos(name, drive_file_id)`)
    .eq("album_id", albumId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`doc_yeu_cau_that_bai: ${error.message}`);
  return (data ?? []) as EditRequestStudio[];
}

type AlbumTom = { id: string; owner_id: string; title: string | null };
type KetQua = { ok: true; yeuCau: EditRequest } | { ok: false; error: string; status?: number };

/** Khách tạo một yêu cầu. Báo studio bằng chuông + push. */
export async function taoYeuCau(db: any, album: AlbumTom, body: { photoId?: unknown; marks?: unknown; note?: unknown }): Promise<KetQua> {
  const photoId = String(body.photoId ?? "");
  if (!UUID.test(photoId)) return { ok: false, error: "photo_id_sai" };
  const marks = kiemMarks(body.marks);
  if (!marks) return { ok: false, error: "vung_khoanh_sai" };
  const note = lamSachGhiChu(body.note);

  const { data: photo } = await db.from("photos").select("id, name").eq("id", photoId).eq("album_id", album.id).maybeSingle();
  if (!photo) return { ok: false, error: "anh_khong_thuoc_album", status: 404 };

  // Link album là công khai: chặn một người gửi vô hạn yêu cầu.
  const { count } = await db
    .from("photo_edit_requests")
    .select("id", { count: "exact", head: true })
    .eq("album_id", album.id)
    .in("status", ["moi", "dang_sua"]);
  if ((count ?? 0) >= MO_TOI_DA_MOI_ALBUM) return { ok: false, error: "qua_nhieu_yeu_cau", status: 429 };

  const { data, error } = await db.from("photo_edit_requests").insert({ album_id: album.id, photo_id: photoId, marks, note }).select(COT).single();
  if (error) throw new Error(`tao_yeu_cau_that_bai: ${error.message}`);

  const ten = String(photo.name ?? "").replace(/\.[a-z0-9]{2,5}$/i, "") || "một ảnh";
  const message = `Khách yêu cầu sửa ảnh “${ten}”${album.title ? ` (album “${album.title}”)` : ""}: ${marks.length} chỗ khoanh${note ? ` — ${note.slice(0, 140)}` : ""}`;
  await baoStudio(db, album, message, "Khách yêu cầu sửa ảnh");
  return { ok: true, yeuCau: data as EditRequest };
}

async function baoStudio(db: any, album: AlbumTom, message: string, title: string): Promise<void> {
  try {
    await db.from("studio_notifications").insert({ owner_id: album.owner_id, album_id: album.id, kind: "photo_edit", message });
  } catch {
    /* thông báo hỏng không được làm hỏng yêu cầu của khách */
  }
  try {
    await sendPushToOwner(album.owner_id, { title, body: message, url: `/dashboard/albums/${album.id}#yeu-cau-sua`, tag: `photo-edit-${album.id}` });
  } catch {
    /* push chưa cấu hình VAPID → bỏ qua */
  }
}

async function docMot(db: any, albumId: string, id: string): Promise<EditRequest | null> {
  if (!UUID.test(id)) return null;
  const { data } = await db.from("photo_edit_requests").select(COT).eq("id", id).eq("album_id", albumId).maybeSingle();
  return (data as EditRequest) ?? null;
}

/**
 * Ghi trạng thái mới CÓ ĐIỀU KIỆN trạng thái cũ (`eq status tu`): hai người bấm
 * cùng lúc thì chỉ một lượt ăn, lượt kia nhận "da_doi" thay vì đè lên nhau.
 */
async function ghi(db: any, r: EditRequest, patch: Record<string, unknown>): Promise<KetQua> {
  const { data, error } = await db
    .from("photo_edit_requests")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", r.id)
    .eq("status", r.status)
    .select(COT)
    .maybeSingle();
  if (error) throw new Error(`ghi_yeu_cau_that_bai: ${error.message}`);
  if (!data) return { ok: false, error: "da_doi", status: 409 };
  return { ok: true, yeuCau: data as EditRequest };
}

/** Khách Duyệt / Sửa tiếp. */
export async function khachQuyet(db: any, album: AlbumTom, body: { id?: unknown; action?: unknown; note?: unknown }): Promise<KetQua> {
  const action = body.action as HanhDongKhach;
  if (action !== "duyet" && action !== "sua_tiep") return { ok: false, error: "hanh_dong_sai" };
  const r = await docMot(db, album.id, String(body.id ?? ""));
  if (!r) return { ok: false, error: "khong_thay", status: 404 };
  const moi = sauKhiKhach(r.status, action);
  if (!moi) return { ok: false, error: "khong_duoc_phep", status: 409 };
  const kq = await ghi(db, r, { status: moi, ...(action === "sua_tiep" ? { note: ghiChuSuaTiep(r.note, String(body.note ?? "")) } : {}) });
  if (kq.ok && action === "sua_tiep") await baoStudio(db, album, `Khách muốn sửa tiếp một ảnh${album.title ? ` (album “${album.title}”)` : ""}${body.note ? `: ${lamSachGhiChu(body.note).slice(0, 140)}` : ""}`, "Khách muốn sửa tiếp");
  return kq;
}

/** Studio đổi trạng thái (+ link file đã sửa, lời nhắn). */
export async function studioDoi(db: any, albumId: string, body: { id?: unknown; action?: unknown; afterLink?: unknown; reply?: unknown }): Promise<KetQua> {
  const action = body.action as HanhDongStudio;
  if (action !== "dang_sua" && action !== "da_sua" && action !== "moi") return { ok: false, error: "hanh_dong_sai" };
  const r = await docMot(db, albumId, String(body.id ?? ""));
  if (!r) return { ok: false, error: "khong_thay", status: 404 };
  const moi: EditStatus | null = sauKhiStudio(r.status, action);
  if (!moi) return { ok: false, error: "khong_duoc_phep", status: 409 };
  const patch: Record<string, unknown> = { status: moi };
  if (action === "da_sua") {
    const f = idFileSua(body.afterLink);
    if (!f.ok) return { ok: false, error: f.loi };
    patch.after_drive_file_id = f.id;
    patch.studio_reply = lamSachGhiChu(body.reply) || null;
  }
  return ghi(db, r, patch);
}
