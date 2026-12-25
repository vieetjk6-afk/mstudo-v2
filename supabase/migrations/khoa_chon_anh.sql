-- ============================================================================
-- KHOÁ LỰA CHỌN sau khi khách chốt gửi studio + YÊU CẦU CHỌN THÊM.
--
-- VÌ SAO
-- Link album chọn ảnh thường được khách gửi cho cả nhà (cô dâu, chú rể, mẹ…).
-- Trước đây khách bấm "Đã chọn xong" rồi mà ai cầm link vẫn bỏ chọn / chọn
-- thêm được — studio đang lọc ảnh theo danh sách 80 tấm thì danh sách âm thầm
-- thành 76. Giờ bấm chốt là KHOÁ: trang khách chỉ còn xem, route ghi lựa chọn
-- từ chối mọi thay đổi. Muốn chọn thêm thì khách gửi "yêu cầu chọn thêm", studio
-- bấm "Mở lại cho khách chọn" (cột về NULL) — khách chọn tiếp rồi chốt lại.
--
-- CỘT
--   selection_locked_at         lúc khoá (lần khách chốt gần nhất). NULL = mở.
--   selection_more_requested_at lúc khách xin chọn thêm. NULL = không có yêu cầu.
--   selection_more_note         lời nhắn kèm yêu cầu (tuỳ chọn).
--
-- Tách khỏi selection_done_at (album_selection_done.sql): cột đó là "đã từng
-- chốt" để xếp Thư viện album, giữ nguyên ý nghĩa. Album đã chốt TRƯỚC khi chạy
-- migration này có selection_locked_at NULL ⇒ vẫn mở như cũ, không ai bị khoá
-- bất ngờ; chỉ lần chốt kế tiếp mới khoá.
--
-- AN TOÀN KHI CHẠY LẠI: chỉ thêm cột, không đụng dữ liệu cũ. Code cũ không đọc
-- các cột này nên vẫn chạy bình thường trên database mới.
-- ============================================================================

alter table public.albums add column if not exists selection_locked_at timestamptz;
alter table public.albums add column if not exists selection_more_requested_at timestamptz;
alter table public.albums add column if not exists selection_more_note text;

comment on column public.albums.selection_locked_at is
  'Khách chốt lựa chọn gửi studio ⇒ trang chọn ảnh khoá. NULL = khách còn chọn được.';
comment on column public.albums.selection_more_requested_at is
  'Khách đã chốt nhưng xin studio mở lại để chọn thêm. NULL = không có yêu cầu đang chờ.';
comment on column public.albums.selection_more_note is
  'Lời nhắn khách gửi kèm yêu cầu chọn thêm.';
