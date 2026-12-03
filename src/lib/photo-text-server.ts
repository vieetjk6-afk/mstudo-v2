/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * TÌM THEO SỐ BIB / CHỮ — phía máy chủ: giao việc, nhận kết quả, tìm.
 *
 * Máy chủ KHÔNG chạy OCR. Trình duyệt studio đọc chữ (@/lib/photo-text-browser)
 * rồi gửi lên từ khoá đã chuẩn hoá; ở đây chỉ kiểm, ghi hai cột trên photos
 * (text_tokens, text_scanned_at — supabase/migrations/tim_theo_chu.sql) và trả
 * lời câu khách hỏi bằng chỉ mục GIN.
 */

import { effectivePlan, planAllowsTextSearch, type Plan } from "@/lib/plans";
import { locTuKhoa } from "@/lib/photo-text";

/** Ảnh mỗi trang việc. */
export const TRANG_VIEC_CHU = 40;
/** Ảnh tối đa mỗi lô kết quả. */
export const LO_CHU_TOI_DA = 40;
/** Trần thân yêu cầu (byte) — 40 ảnh × 40 từ khoá × 24 ký tự còn dư nhiều. */
export const THAN_CHU_TOI_DA = 80_000;
/** Kết quả tìm tối đa trả cho khách. */
export const KET_QUA_TOI_DA = 2000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ảnh CÓ THỂ đọc chữ: không phải video, có file Drive. */
const coTheDoc = (q: any) => q.eq("is_video", false).neq("drive_file_id", "");

/** Chủ album có gói được dùng tìm theo chữ không. */
export async function chuAlbumDuocTimChu(db: any, ownerId: string | null | undefined): Promise<boolean> {
  if (!ownerId) return false;
  const { data, error } = await db.from("profiles").select("plan, plan_expires_at, role").eq("id", ownerId).maybeSingle();
  if (error || !data) return false;
  const row = data as { plan?: Plan | null; plan_expires_at?: string | null; role?: string | null };
  return planAllowsTextSearch(effectivePlan(row.plan, row.plan_expires_at), row.role === "admin");
}

export type TienDoChuServer = { tong: number; daQuet: number; coChu: number };

/** Ba con số tiến độ của một album. */
export async function tienDoChu(db: any, albumId: string): Promise<TienDoChuServer> {
  const dem = () => coTheDoc(db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", albumId));
  const [tong, da, co] = await Promise.all([dem(), dem().not("text_scanned_at", "is", null), dem().neq("text_tokens", "{}")]);
  for (const r of [tong, da, co]) if (r.error) throw new Error(`dem_anh_that_bai: ${r.error.message}`);
  return { tong: tong.count ?? 0, daQuet: da.count ?? 0, coChu: co.count ?? 0 };
}

/** Tiến độ + một trang ảnh còn chưa đọc chữ. */
export async function layViecChu(db: any, albumId: string): Promise<TienDoChuServer & { anh: { id: string; drive_file_id: string }[] }> {
  const [td, cho] = await Promise.all([
    tienDoChu(db, albumId),
    coTheDoc(db.from("photos").select("id, drive_file_id").eq("album_id", albumId))
      .is("text_scanned_at", null)
      .order("position")
      .order("id")
      .limit(TRANG_VIEC_CHU),
  ]);
  if (cho.error) throw new Error(`doc_anh_cho_that_bai: ${cho.error.message}`);
  return { ...td, anh: cho.data ?? [] };
}

export type LoChu = { photoId: string; tuKhoa: string[] }[];

/** Kiểm thân lô kết quả client gửi. Thuần — có kiểm thử. */
export function kiemLoChu(raw: unknown): { ok: true; lo: LoChu } | { ok: false; loi: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, loi: "lo_rong" };
  if (raw.length > LO_CHU_TOI_DA) return { ok: false, loi: "lo_qua_lon" };
  const seen = new Set<string>();
  const lo: LoChu = [];
  for (const r of raw) {
    const photoId = (r as { photoId?: unknown })?.photoId;
    if (typeof photoId !== "string" || !UUID.test(photoId)) return { ok: false, loi: "photo_id_sai" };
    if (seen.has(photoId)) return { ok: false, loi: "photo_id_trung" };
    seen.add(photoId);
    const tuKhoa = locTuKhoa((r as { tuKhoa?: unknown }).tuKhoa);
    if (!tuKhoa) return { ok: false, loi: "tu_khoa_sai" };
    lo.push({ photoId, tuKhoa });
  }
  return { ok: true, lo };
}

/**
 * Ghi một lô. Mọi photoId phải THUỘC album này — client xấu chỉ làm bẩn được
 * album của chính chủ tài khoản. Ảnh không chữ (phần lớn) ghi gộp một câu.
 */
export async function nhanLoChu(db: any, albumId: string, raw: unknown): Promise<({ ok: true } & TienDoChuServer) | { ok: false; error: string }> {
  const k = kiemLoChu(raw);
  if (!k.ok) return { ok: false, error: k.loi };
  const ids = k.lo.map((r) => r.photoId);
  const { count, error } = await db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", albumId).in("id", ids);
  if (error) throw new Error(`doc_anh_cua_lo_that_bai: ${error.message}`);
  if ((count ?? 0) < ids.length) return { ok: false, error: "anh_khong_thuoc_album" };

  const now = new Date().toISOString();
  const rong = k.lo.filter((r) => r.tuKhoa.length === 0).map((r) => r.photoId);
  const coChu = k.lo.filter((r) => r.tuKhoa.length > 0);
  const viec: Promise<{ error: { message: string } | null }>[] = [];
  if (rong.length) viec.push(db.from("photos").update({ text_tokens: [], text_scanned_at: now }).eq("album_id", albumId).in("id", rong));
  for (const r of coChu) viec.push(db.from("photos").update({ text_tokens: r.tuKhoa, text_scanned_at: now }).eq("album_id", albumId).eq("id", r.photoId));
  for (const r of await Promise.all(viec)) if (r.error) throw new Error(`ghi_chu_that_bai: ${r.error.message}`);
  return { ok: true, ...(await tienDoChu(db, albumId)) };
}

/** Xoá dữ liệu chữ cả album (quét lại từ đầu). */
export async function xoaChu(db: any, albumId: string): Promise<void> {
  const { error } = await db.from("photos").update({ text_tokens: [], text_scanned_at: null }).eq("album_id", albumId).not("text_scanned_at", "is", null);
  if (error) throw new Error(`xoa_chu_that_bai: ${error.message}`);
}

/** Album có ít nhất một ảnh đọc được chữ chưa (để hiện ô tìm cho khách). */
export async function albumCoChu(db: any, albumId: string): Promise<boolean> {
  try {
    const { data, error } = await db.from("photos").select("id").eq("album_id", albumId).neq("text_tokens", "{}").limit(1);
    return !error && (data?.length ?? 0) > 0;
  } catch {
    return false; // chưa chạy migration → coi như không có
  }
}

/** Id các ảnh có ĐỦ mọi từ khoá. */
export async function timTheoChu(db: any, albumId: string, tuKhoa: string[]): Promise<string[]> {
  const { data, error } = await db
    .from("photos")
    .select("id")
    .eq("album_id", albumId)
    .contains("text_tokens", tuKhoa)
    .order("position")
    .limit(KET_QUA_TOI_DA);
  if (error) throw new Error(`tim_chu_that_bai: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}
