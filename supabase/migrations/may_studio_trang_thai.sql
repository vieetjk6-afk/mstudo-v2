-- ============================================================================
-- MStudo Desktop 1.4.9 · TÌNH TRẠNG MÁY STUDIO trên web + BÁO KHI MÁY TẮT LÂU.
-- Chạy 1 lần trong Supabase SQL Editor (sau album_may_studio.sql). An toàn khi
-- chạy lại (idempotent). Thiếu migration này: app vẫn chạy, web chỉ không hiện
-- tình trạng máy và không báo máy tắt.
--
--  - Máy chính (studio_local.device_id) gửi tình trạng mỗi 5 phút
--    (POST /api/desktop/local/status): máy chủ ảnh / tunnel, số lượt xem ảnh,
--    lần đồng bộ Drive cuối, file đang chờ, dung lượng ổ.
--  - Máy im quá `offline_alert_hours` giờ (0 = tắt báo) → báo chủ studio (thông
--    báo + push) MỘT lần cho mỗi đợt tắt; khách mở album lúc máy tắt cũng báo ngay.
-- ============================================================================

alter table public.studio_local add column if not exists status             jsonb;
alter table public.studio_local add column if not exists status_at          timestamptz;
alter table public.studio_local add column if not exists offline_alert_hours integer not null default 2;
alter table public.studio_local add column if not exists offline_alerted_at timestamptz;

alter table public.studio_local drop constraint if exists studio_local_offline_alert_chk;
alter table public.studio_local add constraint studio_local_offline_alert_chk check (offline_alert_hours between 0 and 168);

comment on column public.studio_local.status is 'Tình trạng máy chính do app desktop gửi (tunnel, lượt xem, đồng bộ Drive, ổ đĩa…)';
comment on column public.studio_local.status_at is 'Lần cuối máy chính gửi tình trạng — quá ~12 phút coi như máy tắt';
comment on column public.studio_local.offline_alert_hours is 'Báo chủ studio khi máy chính tắt quá N giờ (0 = không báo)';
comment on column public.studio_local.offline_alerted_at is 'Đã báo máy tắt cho đợt tắt hiện tại (xoá khi máy gửi tình trạng lại)';

create index if not exists studio_local_status_at_idx on public.studio_local (status_at) where device_id is not null;
