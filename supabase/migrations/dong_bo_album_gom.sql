-- ============================================================================
-- GOM CÁC LẦN ĐỒNG BỘ LẠI ALBUM CỦA HỢP ĐỒNG (MStudo Desktop)
--
-- App desktop tải ảnh lên Drive theo từng đợt nhỏ (vòng theo dõi 10 giây) và
-- sau MỖI đợt lại xin máy chủ đồng bộ lại album — mỗi lần đọc toàn bộ danh sách
-- ảnh của album từ Supabase. Thợ chép ảnh từ thẻ nhớ dần dần là hàng chục lượt
-- đồng bộ một buổi, lưu lượng Supabase tăng vọt.
--
-- Giờ máy chủ chỉ đồng bộ một hợp đồng tối đa mỗi vài phút. Yêu cầu đến sớm hơn
-- thì đánh dấu drive_resync_pending_at = "còn nợ một lần đồng bộ"; lần desktop
-- hỏi danh sách hợp đồng kế tiếp, máy chủ trả nợ những hợp đồng đã chờ đủ lâu —
-- không đợt ảnh nào bị bỏ sót.
--
-- Bản web chịu được lúc CHƯA chạy file này: thiếu cột thì đồng bộ ngay như cũ.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists drive_resync_pending_at timestamptz;

comment on column public.studio_contracts.drive_resync_pending_at is
  'Desktop xin đồng bộ lại album khi vừa đồng bộ xong — còn nợ một lần, máy chủ trả bù sau vài phút. Null = không nợ.';

-- Tìm nhanh hợp đồng còn nợ đồng bộ của một studio (rất ít dòng khác null).
create index if not exists studio_contracts_resync_pending_idx
  on public.studio_contracts (owner_id)
  where drive_resync_pending_at is not null;

notify pgrst, 'reload schema';
