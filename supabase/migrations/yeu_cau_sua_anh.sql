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

-- Khoá khách: sha256 của chuỗi ngẫu nhiên trình duyệt khách tự giữ. Mỗi khách
-- chỉ thấy / duyệt yêu cầu của mình dù cả nhóm dùng chung link album. Dòng cũ
-- (null) vẫn hiện cho mọi khách của album đó.
alter table public.photo_edit_requests add column if not exists requester_hash text;
create index if not exists photo_edit_requests_requester_idx
  on public.photo_edit_requests (album_id, requester_hash);

-- Chặn dữ liệu quá cỡ / sai dạng kể cả khi ghi thẳng vào bảng. NOT VALID: không
-- quét lại dòng cũ, chỉ áp cho dòng ghi mới.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'photo_edit_requests_gioi_han') then
    alter table public.photo_edit_requests add constraint photo_edit_requests_gioi_han check (
      jsonb_typeof(marks) = 'array'
      and jsonb_array_length(marks) <= 8
      and length(note) <= 1000
      and coalesce(length(studio_reply), 0) <= 500
      and (after_drive_file_id is null or after_drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$')
      and (requester_hash is null or requester_hash ~ '^[0-9a-f]{64}$')
    ) not valid;
  end if;
end $$;

-- RLS: chủ album (và admin) CHỈ ĐỌC. Mọi lượt ghi (khách lẫn studio) đi qua API
-- route bằng service role, nơi đã kiểm ảnh thuộc album, trạng thái, độ dài…
-- Cho ghi thẳng qua PostgREST thì chủ album gắn được photo_id của album người
-- khác vào yêu cầu của mình và đọc ngược tên / file Drive của ảnh đó.
alter table public.photo_edit_requests enable row level security;
drop policy if exists photo_edit_requests_owner_rw on public.photo_edit_requests;
drop policy if exists photo_edit_requests_owner_read on public.photo_edit_requests;
create policy photo_edit_requests_owner_read on public.photo_edit_requests
  for select using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );
