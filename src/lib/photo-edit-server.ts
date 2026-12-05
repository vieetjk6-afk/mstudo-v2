/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * YÊU CẦU SỬA ẢNH — phía máy chủ (đọc / tạo / đổi trạng thái).
 *
 * Luật nằm ở @/lib/photo-edit (thuần, có kiểm thử); file này chỉ nói chuyện
 * với DB và báo cho studio. Dùng chung cho route khách (theo slug album) và
 * route studio (theo id album) — cả hai đã tự kiểm quyền trước khi gọi vào.
 */

import { createHash } from "node:crypto";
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

/** Tối đa yêu cầu MỚI mỗi album trong một giờ (mọi khách cộng lại) — link album công khai. */
const TOI_DA_MOI_GIO = 30;
/** Hai push "yêu cầu sửa ảnh" của cùng album cách nhau ít nhất chừng này (chuông vẫn ghi đủ). */
const GOP_PUSH_MS = 10 * 60_000;

/**
 * KHOÁ KHÁCH — chuỗi ngẫu nhiên trình duyệt tự sinh và giữ (localStorage), gửi
 * kèm header `x-edit-key`. DB chỉ lưu sha256 của nó. Nhờ vậy mỗi khách chỉ
 * thấy và chỉ duyệt được yêu cầu của CHÍNH MÌNH, dù cả nhóm dùng chung link
 * (và mật khẩu) album. null = thiếu / sai dạng.
 */
export function bamKhoaKhach(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(s)) return null;
  return createHash("sha256").update(`photo-edit:${s}`).digest("hex");
}

/**
 * Yêu cầu của MỘT khách trong album, mới nhất trước. Dòng tạo trước khi có khoá
 * khách (requester_hash null) vẫn hiện cho mọi khách để không mất lịch sử.
 */
export async function dsYeuCau(db: any, albumId: string, khoa: string | null): Promise<EditRequest[]> {
  let q = db.from("photo_edit_requests").select(COT).eq("album_id", albumId);
  q = khoa ? q.or(`requester_hash.is.null,requester_hash.eq.${khoa}`) : q.is("requester_hash", null);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(500);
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
export async function taoYeuCau(db: any, album: AlbumTom, khoa: string | null, body: { photoId?: unknown; marks?: unknown; note?: unknown }): Promise<KetQua> {
  if (!khoa) return { ok: false, error: "thieu_khoa" };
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
  // Hạn mức theo GIỜ của cả album — chặn người đổi IP liên tục để dội chuông studio.
  const { count: trongGio } = await db
    .from("photo_edit_requests")
    .select("id", { count: "exact", head: true })
    .eq("album_id", album.id)
    .gte("created_at", new Date(Date.now() - 3600_000).toISOString());
  if ((trongGio ?? 0) >= TOI_DA_MOI_GIO) return { ok: false, error: "qua_nhieu_yeu_cau", status: 429 };

  const { data, error } = await db
    .from("photo_edit_requests")
    .insert({ album_id: album.id, photo_id: photoId, marks, note, requester_hash: khoa })
    .select(COT)
    .single();
  if (error) throw new Error(`tao_yeu_cau_that_bai: ${error.message}`);

  const ten = String(photo.name ?? "").replace(/\.[a-z0-9]{2,5}$/i, "") || "một ảnh";
  const tom = `Khách yêu cầu sửa ảnh “${ten}”${album.title ? ` (album “${album.title}”)` : ""}: ${marks.length} chỗ khoanh`;
  // Ghi chú của khách chỉ vào CHUÔNG (trong app, rõ là lời khách) — không vào push,
  // để không ai mượn thông báo của mstudo gửi chữ tuỳ ý lên điện thoại studio.
  await baoStudio(db, album, note ? `${tom}. Khách ghi: “${note.slice(0, 140)}”` : tom, "Khách yêu cầu sửa ảnh", tom);
  return { ok: true, yeuCau: data as EditRequest };
}

async function baoStudio(db: any, album: AlbumTom, message: string, title: string, pushBody: string): Promise<void> {
  // Gộp push: album vừa có thông báo "photo_edit" trong 10 phút → chỉ ghi chuông.
  let guiPush = true;
  try {
    const { count } = await db
      .from("studio_notifications")
      .select("id", { count: "exact", head: true })
      .eq("album_id", album.id)
      .eq("kind", "photo_edit")
      .gte("created_at", new Date(Date.now() - GOP_PUSH_MS).toISOString());
    guiPush = (count ?? 0) === 0;
  } catch {
    /* không đếm được thì vẫn gửi */
  }
  try {
    await db.from("studio_notifications").insert({ owner_id: album.owner_id, album_id: album.id, kind: "photo_edit", message });
  } catch {
    /* thông báo hỏng không được làm hỏng yêu cầu của khách */
  }
  if (!guiPush) return;
  try {
    await sendPushToOwner(album.owner_id, { title, body: pushBody, url: `/dashboard/albums/${album.id}#yeu-cau-sua`, tag: `photo-edit-${album.id}` });
  } catch {
    /* push chưa cấu hình VAPID → bỏ qua */
  }
}

async function docMot(db: any, albumId: string, id: string): Promise<(EditRequest & { requester_hash?: string | null }) | null> {
  if (!UUID.test(id)) return null;
  const { data } = await db.from("photo_edit_requests").select(`${COT}, requester_hash`).eq("id", id).eq("album_id", albumId).maybeSingle();
  return data ?? null;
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
export async function khachQuyet(db: any, album: AlbumTom, khoa: string | null, body: { id?: unknown; action?: unknown; note?: unknown }): Promise<KetQua> {
  const action = body.action as HanhDongKhach;
  if (action !== "duyet" && action !== "sua_tiep") return { ok: false, error: "hanh_dong_sai" };
  const r = await docMot(db, album.id, String(body.id ?? ""));
  // Chỉ người gửi mới duyệt / mở lại được (dòng cũ chưa có khoá: ai trong album cũng được).
  if (!r || (r.requester_hash && r.requester_hash !== khoa)) return { ok: false, error: "khong_thay", status: 404 };
  const moi = sauKhiKhach(r.status, action);
  if (!moi) return { ok: false, error: "khong_duoc_phep", status: 409 };
  const kq = await ghi(db, r, { status: moi, ...(action === "sua_tiep" ? { note: ghiChuSuaTiep(r.note, String(body.note ?? "")) } : {}) });
  if (kq.ok && action === "sua_tiep") {
    const tom = `Khách muốn sửa tiếp một ảnh${album.title ? ` (album “${album.title}”)` : ""}`;
    const them = lamSachGhiChu(body.note);
    await baoStudio(db, album, them ? `${tom}. Khách ghi: “${them.slice(0, 140)}”` : tom, "Khách muốn sửa tiếp", tom);
  }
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
