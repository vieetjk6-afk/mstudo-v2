-- ============================================================================
-- TÌM ẢNH THEO SỐ BIB / CHỮ TRÊN ẢNH (album sự kiện: giải chạy, hội thao…)
--
-- Studio bấm "Quét chữ" ở trang album → TRÌNH DUYỆT STUDIO đọc chữ trên từng
-- ảnh (OCR, @/lib/photo-text-browser) rồi gửi lên đúng danh sách TỪ KHOÁ đã
-- chuẩn hoá. Máy chủ không chạy OCR, không tốn CPU Vercel. Khách gõ "1234" là
-- ra những tấm có số áo 1234.
--
-- Chỉ là HAI CỘT trên photos, không phải bảng mới:
--   • text_tokens     — từ khoá đã chuẩn hoá (IN HOA, bỏ dấu). Rỗng = quét rồi
--                       mà không thấy chữ nào.
--   • text_scanned_at — dấu "đã quét". Phải có riêng vì ảnh không có chữ cũng
--                       là đã quét (cùng lý do với faces_scanned_at).
--
-- Album không bao giờ được quét chữ thì hai cột này để trống: không tốn gì.
-- Chạy trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.photos
  add column if not exists text_tokens text[] not null default '{}';
alter table public.photos
  add column if not exists text_scanned_at timestamptz;

-- Khách tìm: photos.album_id = ? AND text_tokens @> '{1234}'. Chỉ mục ĐẦY ĐỦ,
-- không phải chỉ mục một phần (where text_tokens <> '{}'): Postgres không tự
-- suy ra "@> '{1234}'" kéo theo "mảng khác rỗng", nên chỉ mục một phần sẽ không
-- bao giờ được dùng. Mảng rỗng gần như không chiếm chỗ trong GIN.
create index if not exists photos_text_tokens_gin
  on public.photos using gin (text_tokens);
