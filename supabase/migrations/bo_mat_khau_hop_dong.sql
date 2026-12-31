-- ============================================================================
-- BỎ MẬT KHẨU SĐT KHI HỢP ĐỒNG HOÀN THÀNH (bật lại được)
--
-- portal_open        : studio cho khách mở trang hợp đồng / trang riêng không cần
--                      nhập SĐT. App chỉ nghe cột này khi status = 'completed'.
-- portal_open_albums : mật khẩu (đã băm) của các album thuộc hợp đồng lúc bỏ khoá,
--                      {album_id: password_hash} — để bật lại đúng mật khẩu cũ.
--
-- Mặc định vẫn khoá. Chỉ cần studio_contracts. Chạy lại an toàn.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists portal_open boolean not null default false,
  add column if not exists portal_open_albums jsonb;

notify pgrst, 'reload schema';
