import type { createAdminClient } from "@/lib/supabase/admin";

/* ═══════════════════════════════════════════════════════════════════════════
   KHOÁ LỰA CHỌN ẢNH (migrations/khoa_chon_anh.sql)

   Khách bấm "Chốt & gửi studio" ⇒ album khoá: trang khách chỉ còn xem, route
   ghi lựa chọn từ chối mọi thay đổi. Muốn chọn thêm thì khách gửi yêu cầu,
   studio bấm "Mở lại cho khách chọn".

   Đọc qua MỘT hàm, tách khỏi câu select chính của album: database chưa chạy
   migration thì cột chưa có, và một câu select có tên cột lạ làm PostgREST trả
   400 cho CẢ câu — trang album sẽ báo "không tìm thấy" thay vì chỉ thiếu khoá.
   Ở đây lỗi ⇒ coi như album đang mở, đúng hành vi trước khi có tính năng.
   ═══════════════════════════════════════════════════════════════════════════ */

export type SelectionLock = {
  /** Lúc khách chốt và khoá. null = khách còn chọn được. */
  lockedAt: string | null;
  /** Lúc khách xin chọn thêm (chỉ có nghĩa khi đang khoá). */
  moreRequestedAt: string | null;
  moreNote: string | null;
};

export const NO_LOCK: SelectionLock = { lockedAt: null, moreRequestedAt: null, moreNote: null };

export const LOCK_COLS = "selection_locked_at, selection_more_requested_at, selection_more_note";

type LockRow = {
  selection_locked_at?: string | null;
  selection_more_requested_at?: string | null;
  selection_more_note?: string | null;
} | null;

export function lockFromRow(row: LockRow): SelectionLock {
  if (!row?.selection_locked_at) return NO_LOCK;
  return {
    lockedAt: row.selection_locked_at,
    moreRequestedAt: row.selection_more_requested_at ?? null,
    moreNote: row.selection_more_note ?? null,
  };
}

export async function readSelectionLock(admin: ReturnType<typeof createAdminClient>, albumId: string): Promise<SelectionLock> {
  const { data, error } = await admin.from("albums").select(LOCK_COLS).eq("id", albumId).maybeSingle();
  if (error) return NO_LOCK;
  return lockFromRow(data as LockRow);
}

/** Lời nhắn khách gửi kèm yêu cầu chọn thêm — cắt gọn, bỏ khoảng trắng thừa. */
export function cleanMoreNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\s+\n/g, "\n").trim().slice(0, 500);
  return t || null;
}
