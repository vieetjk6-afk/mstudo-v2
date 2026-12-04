-- ============================================================================
-- TUỲ CHỌN TẶNG THIỆP CƯỚI ONLINE CỦA TỪNG HỢP ĐỒNG
--
-- Hai công tắc studio bật/tắt ngay trong trang hợp đồng (thẻ "Thiệp cưới online
-- tặng khách"):
--
--   • gift_invitation_off = true  → TẮT HẲN tặng thiệp cho hợp đồng này: không tự
--     tạo/gửi trước ngày cưới, không tự tạo khi khách mở trang Quà cưới, và thiệp
--     (nếu đã có) không hiện trong cổng khách. Mặc định false.
--   • gift_invitation_zalo = false → khi tự tặng thiệp, KHÔNG nhắn link qua Zalo
--     (vẫn gửi email nếu có, không thì giao studio việc gửi link tay). Mặc định
--     true.
--
-- Bản web chịu được lúc CHƯA chạy file này: thiếu cột thì coi như mặc định
-- (tặng, có gửi Zalo).
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists gift_invitation_off boolean not null default false,
  add column if not exists gift_invitation_zalo boolean not null default true;

comment on column public.studio_contracts.gift_invitation_off is
  'Tắt hẳn tặng thiệp cưới online cho hợp đồng: không tự tạo/gửi, ẩn thiệp khỏi cổng khách.';
comment on column public.studio_contracts.gift_invitation_zalo is
  'Tự tặng thiệp: có nhắn link sửa thiệp cho khách qua Zalo không (false = chỉ email / việc gửi tay).';

notify pgrst, 'reload schema';
