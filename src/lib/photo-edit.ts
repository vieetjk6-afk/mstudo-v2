/**
 * YÊU CẦU SỬA ẢNH — phần LUẬT (thuần, không DOM, không DB; có kiểm thử
 * desktop/test/photo-edit.mjs).
 *
 * Khách khoanh một hay vài vùng trên ảnh + ghi chú → studio sửa → dán link file
 * đã sửa → khách xem trước/sau rồi Duyệt hoặc Sửa tiếp. Bảng:
 * supabase/migrations/yeu_cau_sua_anh.sql.
 *
 * Luật chuyển trạng thái nằm Ở ĐÂY, một chỗ, cho cả hai phía (route khách và
 * route studio): hai nơi tự viết điều kiện thì sớm muộn khách "duyệt" được một
 * tấm studio còn chưa sửa.
 */

import { extractFileId } from "@/lib/drive";

/** Một vùng khoanh: hình elip, toạ độ chuẩn hoá 0…1 theo khung ảnh. */
export type Mark = { x: number; y: number; rx: number; ry: number };

export type EditStatus = "moi" | "dang_sua" | "da_sua" | "duyet";

export type EditRequest = {
  id: string;
  photo_id: string;
  marks: Mark[];
  note: string;
  status: EditStatus;
  after_drive_file_id: string | null;
  studio_reply: string | null;
  created_at: string;
  updated_at: string;
};

/** Yêu cầu kèm tên + file Drive của ảnh (màn studio). */
export type EditRequestStudio = EditRequest & { photo: { name: string; drive_file_id: string } | null };

export const TRANG_THAI: Record<EditStatus, { nhan: string; tone: "amber" | "blue" | "green" | "gray" }> = {
  moi: { nhan: "Chờ studio", tone: "amber" },
  dang_sua: { nhan: "Studio đang sửa", tone: "blue" },
  da_sua: { nhan: "Đã sửa — chờ khách duyệt", tone: "green" },
  duyet: { nhan: "Khách đã duyệt", tone: "gray" },
};

/** Tối đa vùng khoanh mỗi yêu cầu — quá thì khách nên gửi hai yêu cầu. */
export const VUNG_TOI_DA = 8;
/** Độ dài ghi chú tối đa. */
export const GHI_CHU_TOI_DA = 500;
/** Bán kính nhỏ nhất (theo cạnh ảnh) — một cú chạm nhầm không thành vùng khoanh. */
export const BAN_KINH_MIN = 0.015;
/** Số yêu cầu đang mở tối đa mỗi album — chặn spam qua link công khai. */
export const MO_TOI_DA_MOI_ALBUM = 300;

const lam = (v: number) => Math.round(v * 10_000) / 10_000;

/** Kiểm và làm tròn các vùng khoanh client gửi. null = không hợp lệ. */
export function kiemMarks(raw: unknown): Mark[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > VUNG_TOI_DA) return null;
  const out: Mark[] = [];
  for (const m of raw) {
    const { x, y, rx, ry } = (m ?? {}) as Record<string, unknown>;
    if (![x, y, rx, ry].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    const [nx, ny, nrx, nry] = [x, y, rx, ry] as number[];
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    if (nrx < BAN_KINH_MIN || nry < BAN_KINH_MIN || nrx > 0.75 || nry > 0.75) return null;
    out.push({ x: lam(nx), y: lam(ny), rx: lam(nrx), ry: lam(nry) });
  }
  return out;
}

/** Ghi chú: cắt khoảng trắng, bỏ ký tự điều khiển, trần độ dài. */
export function lamSachGhiChu(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim()
    .slice(0, GHI_CHU_TOI_DA);
}

/**
 * Vùng khoanh từ hai điểm kéo chuột (đã chuẩn hoá 0…1): tâm ở giữa, bán kính
 * nửa cạnh. Kéo quá nhỏ (một cú chạm) → vòng tròn mặc định quanh điểm chạm,
 * vì trên điện thoại "chạm vào chỗ cần sửa" tự nhiên hơn "kéo một vòng".
 */
export function vungTuHaiDiem(a: { x: number; y: number }, b: { x: number; y: number }, tiLe = 1): Mark {
  const kep = (v: number) => Math.min(1, Math.max(0, v));
  const rx = Math.abs(b.x - a.x) / 2;
  const ry = Math.abs(b.y - a.y) / 2;
  if (rx < BAN_KINH_MIN && ry < BAN_KINH_MIN) {
    // Vòng tròn THẬT trên màn hình: bán kính theo y phải bù tỉ lệ khung ảnh.
    const r = 0.06;
    return { x: kep(a.x), y: kep(a.y), rx: r, ry: Math.min(0.75, r * tiLe) };
  }
  return {
    x: kep((a.x + b.x) / 2),
    y: kep((a.y + b.y) / 2),
    rx: Math.min(0.75, Math.max(BAN_KINH_MIN, rx)),
    ry: Math.min(0.75, Math.max(BAN_KINH_MIN, ry)),
  };
}

export type HanhDongStudio = "dang_sua" | "da_sua" | "moi";
export type HanhDongKhach = "duyet" | "sua_tiep";

/** Trạng thái kế tiếp khi STUDIO bấm, hoặc null nếu không được phép. */
export function sauKhiStudio(tu: EditStatus, hanhDong: HanhDongStudio): EditStatus | null {
  if (hanhDong === "dang_sua") return tu === "moi" ? "dang_sua" : null;
  if (hanhDong === "da_sua") return tu === "moi" || tu === "dang_sua" ? "da_sua" : null;
  // Mở lại: lỡ bấm "đã sửa", hay khách gọi điện báo chưa ưng.
  if (hanhDong === "moi") return tu === "da_sua" || tu === "dang_sua" ? "moi" : null;
  return null;
}

/**
 * Trạng thái kế tiếp khi KHÁCH bấm. Khách chỉ được quyết khi studio đã báo sửa
 * xong — duyệt một tấm studio chưa đụng tới là vô nghĩa.
 */
export function sauKhiKhach(tu: EditStatus, hanhDong: HanhDongKhach): EditStatus | null {
  if (tu !== "da_sua") return null;
  return hanhDong === "duyet" ? "duyet" : "moi";
}

/** Ghi chú sau khi khách bấm "Sửa tiếp": giữ lịch sử, thêm dòng mới. */
export function ghiChuSuaTiep(cu: string, them: string): string {
  const t = lamSachGhiChu(them);
  if (!t) return cu;
  return `${cu}${cu ? "\n" : ""}— Sửa tiếp: ${t}`.slice(-GHI_CHU_TOI_DA * 2);
}

/**
 * Link file đã sửa → id file Drive. Nhận link chia sẻ, link mở, hoặc id trần.
 * Link THƯ MỤC bị từ chối (studio hay dán nhầm thư mục giao khách).
 */
export function idFileSua(raw: unknown): { ok: true; id: string | null } | { ok: false; loi: "link_thu_muc" | "link_sai" } {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: true, id: null };
  if (/\/folders\//.test(s)) return { ok: false, loi: "link_thu_muc" };
  const id = extractFileId(s);
  return id ? { ok: true, id } : { ok: false, loi: "link_sai" };
}
