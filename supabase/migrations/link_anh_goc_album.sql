-- ============================================================================
-- LINK ẢNH GỐC CỦA ALBUM — studio tự dán ở Cài đặt album.
--
-- Nút "Tải ảnh gốc" trên trang khách mở thư mục nguồn của album. Album lấy ảnh
-- thẳng từ máy studio thì thư mục nguồn chỉ có ảnh thu nhỏ, nên không có gì để
-- khách tải cả loạt. Có link này thì nút mở đúng thư mục studio đã dán.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent). Chưa chạy thì
-- trang khách vẫn như cũ, chỉ ô "Link ảnh gốc" chưa lưu được.
-- ============================================================================
alter table public.albums add column if not exists original_url text;

notify pgrst, 'reload schema';
