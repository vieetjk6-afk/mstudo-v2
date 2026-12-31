-- ============================================================================
-- THẢ TIM Ở ALBUM GIAO KHÁCH — lưu về studio.
--
-- Trước đây tim ở /album/[slug] chỉ nằm trong trình duyệt của khách, studio mở
-- album thấy "0 lượt chọn" dù khách đã thả tim.
--
-- Bảng RIÊNG, không gộp vào public.selections: selections là ảnh khách chọn để
-- CHỈNH SỬA (Lọc ảnh, app desktop, nhắc Zalo… đều đọc) — cùng lý do dislikes và
-- print_picks tách riêng. Danh sách tim là CHUNG cho mọi người cầm link (như lượt
-- chọn ảnh); visitor_id chỉ ghi máy nào đã thả.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent). Thiếu bảng
-- này thì tim vẫn lưu trên máy khách như cũ, chạy xong khách mở lại là tự gửi.
-- ============================================================================
create table if not exists public.album_hearts (
  id          uuid primary key default gen_random_uuid(),
  album_id    uuid not null references public.albums (id) on delete cascade,
  photo_id    uuid not null references public.photos (id) on delete cascade,
  photo_name  text not null default '',
  visitor_id  text not null check (length(visitor_id) between 8 and 64),
  created_at  timestamptz not null default now(),
  unique (album_id, visitor_id, photo_id)
);
create index if not exists album_hearts_photo_idx on public.album_hearts (photo_id);

-- RLS: chủ album (và admin) CHỈ ĐỌC; khách ghi qua service role trong
-- /api/album/[slug]/hearts.
alter table public.album_hearts enable row level security;
drop policy if exists album_hearts_owner_read on public.album_hearts;
create policy album_hearts_owner_read on public.album_hearts
  for select using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

-- Cấp quyền rõ ràng: project Supabase đời mới không tự mở bảng mới cho API, thiếu
-- là mọi lượt đọc / ghi báo "permission denied" dù bảng đã có.
revoke all on table public.album_hearts from anon;
grant select on table public.album_hearts to authenticated;
grant all on table public.album_hearts to service_role;

notify pgrst, 'reload schema';
