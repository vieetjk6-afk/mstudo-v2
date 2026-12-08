-- ============================================================================
-- MStudo Desktop 1.4 · ALBUM TỪ MÁY STUDIO (ảnh phục vụ thẳng từ máy tính studio
-- qua Cloudflare Tunnel, không qua máy chủ mstudo).
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại (idempotent).
--
-- Mô hình (xem docs/desktop-cong-cu-anh.md, giai đoạn 3):
--  - Studio chọn MỘT máy chính chứa ảnh. Máy chủ tạo cho studio một Cloudflare
--    Tunnel + tên miền con cố định; app desktop chạy cloudflared và một máy chủ
--    ảnh nhỏ (chỉ đọc) trên máy. Ảnh đi: máy studio → Cloudflare → khách.
--  - Mỗi album "dùng link máy studio" có bản đồ drive_file_id → đường dẫn ảnh
--    trên máy (album_local_photos). Trang album thử ảnh từ máy trước, máy tắt thì
--    lùi về ảnh trên Drive:
--      fallback = 'drive' → studio BẬT đồng bộ Drive: ảnh đầy đủ trên Drive studio.
--      fallback = 'thumb' → studio TẮT đồng bộ Drive: ảnh thu nhỏ trên Drive của
--                           mstudo (Drive admin), báo khách "máy studio đang tắt".
--
-- Toàn bộ bảng dưới đây CHỈ service-role đọc/ghi (token tunnel, khoá ký là bí mật).
-- Bảng albums / photos / studio_contracts KHÔNG bị sửa — thiếu migration này thì
-- mọi thứ chạy y như cũ (code đọc bảng mới đều bỏ qua lỗi "chưa có bảng").
-- ============================================================================

-- Cài đặt của studio (1 dòng / chủ studio).
create table if not exists public.studio_local (
  owner_id         uuid primary key references public.profiles (id) on delete cascade,
  drive_sync       boolean not null default true,      -- app desktop có tải ảnh lên Drive studio không
  link_mode        text not null default 'drive',      -- mặc định cho hợp đồng mới: 'drive' | 'local'
  folder_format    text,                               -- định dạng tên thư mục hợp đồng (null = mặc định)
  folder_format_at timestamptz,                        -- lúc đặt định dạng — chỉ áp dụng cho HĐ tạo SAU mốc này
  device_id        uuid references public.desktop_devices (id) on delete set null, -- máy chính chứa ảnh
  device_name      text,
  hostname         text,                               -- vd sa-k3x9q2.mstudo.vn
  tunnel_id        text,
  tunnel_token     text,                               -- BÍ MẬT: chỉ trả cho máy chính
  dns_record_id    text,
  secret           text,                               -- BÍ MẬT: khoá HMAC ký link ảnh theo album (hex)
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.studio_local drop constraint if exists studio_local_link_mode_chk;
alter table public.studio_local add constraint studio_local_link_mode_chk check (link_mode in ('drive', 'local'));
create unique index if not exists studio_local_hostname_key on public.studio_local (hostname) where hostname is not null;

-- Riêng từng hợp đồng: chọn link (đè mặc định), tên thư mục đã chốt, thư mục ảnh
-- thu nhỏ trên Drive mstudo.
create table if not exists public.contract_local (
  contract_id     uuid primary key references public.studio_contracts (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  link_mode       text,                                -- null = theo mặc định studio
  folder_name     text,                                -- tên thư mục hợp đồng đã chốt (đổi định dạng không ảnh hưởng)
  thumb_folder_id text,                                -- thư mục ảnh thu nhỏ trên Drive mstudo
  updated_at      timestamptz not null default now()
);
alter table public.contract_local drop constraint if exists contract_local_link_mode_chk;
alter table public.contract_local add constraint contract_local_link_mode_chk check (link_mode is null or link_mode in ('drive', 'local'));
create index if not exists contract_local_owner_idx on public.contract_local (owner_id);

-- Album đang dùng link máy studio.
create table if not exists public.album_local (
  album_id     uuid primary key references public.albums (id) on delete cascade,
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  fallback     text not null default 'drive',
  published_at timestamptz not null default now()
);
alter table public.album_local drop constraint if exists album_local_fallback_chk;
alter table public.album_local add constraint album_local_fallback_chk check (fallback in ('drive', 'thumb'));
create index if not exists album_local_owner_idx on public.album_local (owner_id);
-- Đăng dần (desktop 1.4.6): ảnh xong tới đâu lên album tới đó; `pending` = số ảnh
-- app còn đang chuẩn bị, `pending_at` = lúc báo — trang khách hiện "đang tải thêm
-- N ảnh" và tự nạp ảnh mới. Báo cũ quá 15 phút (app tắt giữa chừng) thì bỏ qua.
alter table public.album_local add column if not exists pending integer not null default 0;
alter table public.album_local add column if not exists pending_at timestamptz;

-- Ảnh của album ↔ đường dẫn tương đối trong thư mục hợp đồng trên máy studio.
create table if not exists public.album_local_photos (
  album_id      uuid not null references public.albums (id) on delete cascade,
  drive_file_id text not null,
  local_id      text not null,
  primary key (album_id, drive_file_id)
);

-- Thư mục ảnh thu nhỏ trên Drive mstudo + album đang dùng ảnh trong đó. Để cron
-- /api/cron/cleanup-local-thumbs dọn khi HỢP ĐỒNG đã xoá (contract_id → null):
-- album vẫn còn sau khi xoá hợp đồng và vẫn hiện các ảnh thu nhỏ này, nên chỉ
-- xoá ảnh không còn album nào dùng; hết album thì xoá cả thư mục.
-- owner_id không khoá ngoại: studio xoá tài khoản thì thư mục vẫn phải được dọn.
create table if not exists public.local_thumb_folders (
  folder_id   text primary key,
  owner_id    uuid not null,
  contract_id uuid references public.studio_contracts (id) on delete set null,
  created_at  timestamptz not null default now(),
  checked_at  timestamptz
);
create index if not exists local_thumb_folders_orphan_idx on public.local_thumb_folders (checked_at nulls first) where contract_id is null;
create table if not exists public.local_thumb_albums (
  folder_id text not null references public.local_thumb_folders (folder_id) on delete cascade,
  album_id  uuid not null references public.albums (id) on delete cascade,
  primary key (folder_id, album_id)
);
create index if not exists local_thumb_albums_album_idx on public.local_thumb_albums (album_id);

revoke all on public.studio_local from anon, authenticated;
revoke all on public.contract_local from anon, authenticated;
revoke all on public.album_local from anon, authenticated;
revoke all on public.album_local_photos from anon, authenticated;
alter table public.studio_local enable row level security;
alter table public.contract_local enable row level security;
alter table public.album_local enable row level security;
alter table public.album_local_photos enable row level security;
revoke all on public.local_thumb_folders from anon, authenticated;
revoke all on public.local_thumb_albums from anon, authenticated;
alter table public.local_thumb_folders enable row level security;
alter table public.local_thumb_albums enable row level security;
