-- ============================================================================
-- ALBUM THEO SỰ KIỆN — một hợp đồng có thêm album cho sự kiện khác
-- (vd hợp đồng gồm đính hôn + đám cưới → hai album).
-- Chạy 1 lần trong Supabase SQL Editor (sau schema.sql). An toàn khi chạy lại.
-- Thiếu migration này: hợp đồng vẫn dùng một album như cũ, chỉ không thêm được
-- album thứ hai.
--
--  - Album CHÍNH vẫn ở studio_contracts.selection_album_id / gallery_album_id.
--    Bảng này chỉ giữ album THÊM, mỗi dòng một album.
--  - Xoá hợp đồng hoặc gỡ album khỏi hợp đồng: chỉ mất dòng nối, album còn nguyên.
-- ============================================================================
create table if not exists public.contract_albums (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  album_id    uuid not null references public.albums (id) on delete cascade,
  -- Tên sự kiện khách thấy ở trang riêng ("Đính hôn", "Lễ cưới").
  label       text not null check (length(label) between 1 and 120),
  created_at  timestamptz not null default now(),
  unique (contract_id, album_id)
);
create index if not exists contract_albums_album_idx on public.contract_albums (album_id);
create index if not exists contract_albums_owner_idx on public.contract_albums (owner_id);

-- RLS: chủ studio (và admin) CHỈ ĐỌC. Ghi đi qua API bằng service role, nơi đã
-- kiểm hợp đồng lẫn album đều của đúng studio đó — cho ghi thẳng qua PostgREST
-- thì gắn được album của studio khác vào hợp đồng của mình.
alter table public.contract_albums enable row level security;
drop policy if exists contract_albums_owner_read on public.contract_albums;
create policy contract_albums_owner_read on public.contract_albums
  for select using (owner_id = auth.uid() or public.is_admin());
