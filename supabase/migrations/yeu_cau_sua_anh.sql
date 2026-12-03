-- ============================================================================
-- YÊU CẦU SỬA ẢNH — khách KHOANH chỗ cần sửa ngay trên ảnh
--
-- Thay cho tin nhắn "tấm 245 làm mịn da giúp em": khách mở ảnh trong album,
-- khoanh một hay vài vùng, ghi chú, gửi. Studio thấy đúng tấm, đúng chỗ; sửa
-- xong dán link file đã sửa → khách xem TRƯỚC/SAU rồi bấm Duyệt hoặc Sửa tiếp.
--
-- Trạng thái: moi → dang_sua → da_sua → duyet
--             (da_sua → moi khi khách bấm "Sửa tiếp")
-- Luật chuyển trạng thái nằm ở src/lib/photo-edit.ts (có kiểm thử).
--
-- marks: [{x, y, rx, ry}] — tâm và bán kính hình elip, chuẩn hoá 0…1 theo
-- khung ảnh, nên vẽ lại đúng chỗ ở mọi cỡ ảnh.
--
-- Chạy trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================
create table if not exists public.photo_edit_requests (
  id                  uuid primary key default gen_random_uuid(),
  album_id            uuid not null references public.albums (id) on delete cascade,
  photo_id            uuid not null references public.photos (id) on delete cascade,
  marks               jsonb not null default '[]'::jsonb,
  note                text not null default '',
  status              text not null default 'moi'
                        check (status in ('moi', 'dang_sua', 'da_sua', 'duyet')),
  -- File đã sửa trên Google Drive (studio dán link) → khách xem trước/sau.
  after_drive_file_id text,
  -- Lời nhắn của studio cho khách ("đã làm sáng mặt, giữ nguyên nền").
  studio_reply        text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists photo_edit_requests_album_idx
  on public.photo_edit_requests (album_id, created_at desc);
create index if not exists photo_edit_requests_open_idx
  on public.photo_edit_requests (album_id) where status in ('moi', 'dang_sua');

-- RLS: chủ album (và admin) đọc/ghi; khách ghi qua service role trong API route.
alter table public.photo_edit_requests enable row level security;
drop policy if exists photo_edit_requests_owner_rw on public.photo_edit_requests;
create policy photo_edit_requests_owner_rw on public.photo_edit_requests
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );
