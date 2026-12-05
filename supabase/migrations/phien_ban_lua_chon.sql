-- ============================================================================
-- MỐC "LỰA CHỌN CỦA KHÁCH VỪA ĐỔI" TRÊN MỖI ALBUM
--
-- Trang album của khách (/a/[slug]) hỏi lại lựa chọn mỗi 60 giây để thấy thay
-- đổi từ thiết bị khác (cô dâu + chú rể cùng chọn). Trước đây mỗi lượt đọc LẠI
-- TOÀN BỘ selections + dislikes của album dù không ai đổi gì — album 500 ảnh
-- chọn là vài chục KB mỗi lượt, nhân với mọi tab đang mở.
--
-- Giờ: albums.picks_changed_at tự đổi mỗi khi selections / dislikes của album đổi
-- (trigger theo CÂU LỆNH — lưu 500 ảnh một lượt chỉ cập nhật album một lần).
-- Trang khách gửi kèm mốc đã có; trùng thì máy chủ trả "không đổi" mà không đọc
-- hai bảng kia.
--
-- Bản web chịu được lúc CHƯA chạy file này: thiếu cột thì đọc đủ như cũ.
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.albums
  add column if not exists picks_changed_at timestamptz;

comment on column public.albums.picks_changed_at is
  'Lần cuối selections / dislikes của album đổi (trigger). Trang khách dùng để khỏi đọc lại khi không đổi.';

create or replace function public.albums_picks_touch_ins()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.albums a set picks_changed_at = now()
   where a.id in (select distinct album_id from new_rows);
  return null;
end $$;

create or replace function public.albums_picks_touch_del()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.albums a set picks_changed_at = now()
   where a.id in (select distinct album_id from old_rows);
  return null;
end $$;

revoke all on function public.albums_picks_touch_ins() from public, anon, authenticated;
revoke all on function public.albums_picks_touch_del() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['selections', 'dislikes'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists %I on public.%I', t || '_picks_ins', t);
    execute format('drop trigger if exists %I on public.%I', t || '_picks_upd', t);
    execute format('drop trigger if exists %I on public.%I', t || '_picks_del', t);
    execute format('create trigger %I after insert on public.%I referencing new table as new_rows for each statement execute function public.albums_picks_touch_ins()', t || '_picks_ins', t);
    execute format('create trigger %I after update on public.%I referencing new table as new_rows for each statement execute function public.albums_picks_touch_ins()', t || '_picks_upd', t);
    execute format('create trigger %I after delete on public.%I referencing old table as old_rows for each statement execute function public.albums_picks_touch_del()', t || '_picks_del', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
