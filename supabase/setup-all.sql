-- ══════════════════════════════════════════════════════════════════════════
-- mstudo — CÀI ĐẶT MỘT LẦN CHO PROJECT SUPABASE MỚI
--
-- File này do supabase/build-setup-all.mjs sinh ra — ĐỪNG sửa tay, sửa file
-- gốc rồi chạy lại: node supabase/build-setup-all.mjs
--
-- Cách dùng: mở Supabase → SQL Editor → dán toàn bộ file này → Run.
-- Mọi câu lệnh đều idempotent nên chạy lại nhiều lần vô hại.
--
-- Bố cục: PHẦN 1 tạo bảng, PHẦN 2 vá cột/chỉ mục/hàm/seed, PHẦN 3 cấp quyền.
-- Bộ sinh tự xếp lại theo 3 nhịp đó (giữ nguyên thứ tự tương đối trong mỗi
-- nhịp) vì trong file gốc nhiều policy/grant và `alter table add column` đứng
-- TRƯỚC bảng mà chúng tham chiếu — chạy trên database trắng sẽ lỗi.
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- PHẦN 1 — TẠO BẢNG
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- ▶ schema.sql — Nền: profiles, albums, hợp đồng, studio, site_settings, storage buckets
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Vieetjk Photo Collection — Supabase schema
-- Run this in the Supabase SQL Editor (or via the CLI) once per project.
-- ============================================================================

-- Extensions ----------------------------------------------------------------
create extension if not exists "pgcrypto";

-- ============================================================================
-- profiles: one row per authenticated user (admin or photographer)
-- ============================================================================
create table if not exists public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text not null,
  full_name     text,
  role          text not null default 'photographer'
                  check (role in ('admin', 'photographer')),
  -- per-photographer limits / permissions
  max_albums    integer,                 -- null = unlimited (hard total cap)
  monthly_album_limit integer default 5, -- albums creatable per calendar month (null = unlimited)
  can_zip       boolean not null default false, -- may customers download (ZIP)?
  can_notes     boolean not null default false, -- may customers add notes?
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ============================================================================
-- Row Level Security
-- ============================================================================
alter table public.profiles       enable row level security;

-- ============================================================================
-- albums
-- ============================================================================
create table if not exists public.albums (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  slug            text not null unique,
  title           text not null,
  description     text,
  cover_url       text,
  -- album access password (bcrypt hash, nullable = no password)
  password_hash   text,
  -- max photos a customer may select (null = unlimited)
  selection_limit integer,
  watermark_enabled boolean not null default false,   -- tự chọn: studio tự bật (xem migrations/watermark_opt_in.sql)
  watermark_text  text,   -- null → app falls back to the studio's own name
  status          text not null default 'draft'
                    check (status in ('draft', 'published')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table public.albums         enable row level security;

-- ============================================================================
-- album_sources: each album can have several Google Drive sources (groups),
-- which can be displayed separately or merged together.
-- ============================================================================
create table if not exists public.album_sources (
  id          uuid primary key default gen_random_uuid(),
  album_id    uuid not null references public.albums (id) on delete cascade,
  name        text not null default 'Untitled',
  drive_url   text not null,
  kind        text not null default 'file' check (kind in ('file', 'folder')),
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.album_sources  enable row level security;

-- ============================================================================
-- photos: individual images resolved from sources
-- ============================================================================
create table if not exists public.photos (
  id            uuid primary key default gen_random_uuid(),
  album_id      uuid not null references public.albums (id) on delete cascade,
  source_id     uuid references public.album_sources (id) on delete cascade,
  drive_file_id text not null,
  name          text not null default '',
  position      integer not null default 0,
  created_at    timestamptz not null default now()
);

alter table public.photos         enable row level security;

-- ============================================================================
-- selections: photos chosen by customers (no login required).
-- A customer "session" is identified by a client-generated session_id.
-- ============================================================================
create table if not exists public.selections (
  id               uuid primary key default gen_random_uuid(),
  album_id         uuid not null references public.albums (id) on delete cascade,
  photo_id         uuid not null references public.photos (id) on delete cascade,
  photo_name       text not null default '',
  session_id       text not null,
  client_name      text,
  client_note      text,            -- note left by the customer on this photo
  photographer_note text,           -- note added by the photographer
  created_at       timestamptz not null default now(),
  unique (album_id, photo_id, session_id)
);

alter table public.selections     enable row level security;

-- ============================================================================
-- dislikes: photos the customer explicitly does NOT want (selection albums).
-- Bấm "không thích" → ảnh ẩn khỏi lưới chọn, chuyển sang tab riêng; studio dùng
-- danh sách này để xoá file trên link Drive gốc nếu khách yêu cầu.
-- Bảng riêng để danh sách "khách chọn" (Lọc ảnh, ZIP, thông báo) không lẫn ảnh
-- bị loại. Xem supabase/migrations/album_dislikes.sql.
-- ============================================================================
create table if not exists public.dislikes (
  id           uuid primary key default gen_random_uuid(),
  album_id     uuid not null references public.albums (id) on delete cascade,
  photo_id     uuid not null references public.photos (id) on delete cascade,
  photo_name   text not null default '',
  session_id   text not null,
  client_note  text,
  created_at   timestamptz not null default now(),
  unique (album_id, photo_id, session_id)
);

alter table public.dislikes       enable row level security;

-- ============================================================================
-- album_shares: short-token links to a hand-picked subset of an album's photos.
-- Lets "share N selected photos" produce a short URL (?s=token) instead of
-- cramming every photo id into the query string.
-- ============================================================================
create table if not exists public.album_shares (
  token       text primary key,
  album_id    uuid not null references public.albums (id) on delete cascade,
  photo_ids   text[] not null default '{}',
  created_at  timestamptz not null default now()
);

alter table public.album_shares enable row level security;

-- ============================================================================
-- feedback: client testimonials for a gallery / the photographer
-- ============================================================================
create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  album_id    uuid references public.albums (id) on delete cascade,
  client_name text,
  rating      integer,
  content     text not null,
  approved    boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.feedback enable row level security;

-- ============================================================================
-- site_settings: single-row studio profile + contact info (public read)
-- ============================================================================
create table if not exists public.site_settings (
  id               smallint primary key default 1 check (id = 1),
  profile_name     text not null default 'Vieetjk',
  profile_role     text not null default 'Nhiếp ảnh gia cưới & chân dung · Studio',
  profile_location text not null default 'Hà Nội · Việt Nam',
  profile_bio      text not null default 'Mình là Vieetjk — kể chuyện qua từng khung hình cưới và chân dung. Mỗi buổi chụp được lưu thành một album riêng, nơi bạn thong thả xem lại, đánh dấu những tấm ưng ý nhất và tải về bản gốc bất cứ lúc nào.',
  profile_avatar_url text,
  profile_cover_url  text,
  stat_years       integer not null default 8,
  contact_phone    text not null default '0987 654 321',
  contact_email    text not null default 'hello@vieetjk.studio',
  contact_instagram text not null default '@vieetjk.studio',
  contact_facebook text,
  contact_tiktok   text,
  contact_youtube  text,
  contact_address  text not null default '12 Nhà Thờ, Hoàn Kiếm, Hà Nội',
  contact_hours    text not null default 'Thứ 2 – Chủ nhật · 8:00–20:00',
  updated_at       timestamptz not null default now()
);

alter table public.site_settings enable row level security;

-- ============================================================================
-- bookings: leads from the homepage booking form (insert via service role)
-- ============================================================================
create table if not exists public.bookings (
  id          uuid primary key default gen_random_uuid(),
  service     text not null default 'other',
  name        text not null,
  phone       text not null,
  date        text,
  note        text,
  handled     boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table public.bookings enable row level security;

-- ============================================================================
-- upgrade_requests: photographers asking to lift the free-tier limits
-- (inserted via the service role; admins read/manage)
-- ============================================================================
create table if not exists public.upgrade_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users (id) on delete cascade,
  email       text,
  note        text,
  handled     boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table public.upgrade_requests enable row level security;

-- ============================================================================
-- Monthly album-creation quota. Counted from an append-only creation log so
-- that DELETING an album does NOT free up the monthly quota. Admins exempt.
-- ============================================================================
create table if not exists public.album_creations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.album_creations enable row level security;

-- null = chưa dùng thử lần nào

-- Per-month "filter tool" usage log (free = 10/month).
create table if not exists public.filter_usages (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.filter_usages enable row level security;

-- final price after discount (VND)

-- ============================================================================
-- Discount codes (admin-created). Validated server-side; admins manage.
-- ============================================================================
create table if not exists public.discount_codes (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  percent    integer not null default 0,
  plan       text,            -- null = any paid plan, else 'basic' | 'studio'
  active     boolean not null default true,
  max_uses   integer,         -- null = unlimited; 1 = single use
  used_count integer not null default 0,
  created_at timestamptz not null default now()
);

-- >0 = instant self-serve trial of `plan` for N days
alter table public.discount_codes enable row level security;

-- Per-account redemption log: each code can be used at most once per user.
create table if not exists public.discount_redemptions (
  id         uuid primary key default gen_random_uuid(),
  code       text not null,
  user_id    uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (code, user_id)
);

alter table public.discount_redemptions enable row level security;

create table if not exists public.compress_usages (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users (id) on delete cascade,
  kind       text not null default 'basic',   -- 'basic' | 'picker'
  created_at timestamptz not null default now()
);

alter table public.compress_usages enable row level security;

-- ============================================================================
-- STUDIO MODULE (studio.vieetjk.com) — contracts, crew, salaries, schedule.
-- Studio-plan accounts (and admins) manage contracts; clients view their own
-- contract via an unguessable token (+ phone), crew see their jobs by phone.
-- All public-facing reads/writes go through the service role in API routes,
-- so RLS only needs to cover the owner (logged-in studio) + admin.
-- ============================================================================

-- Contracts -------------------------------------------------------------------
create table if not exists public.studio_contracts (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  code          text,                       -- human reference, e.g. HD-2026-001
  title         text not null default 'Hợp đồng',
  client_name   text,
  client_phone  text,                       -- also the client's view password
  client_email  text,
  shoot_type    text not null default 'photo'
                  check (shoot_type in ('photo', 'video', 'both', 'psc', 'makeup', 'rental', 'prewedding', 'wedding', 'other')),
  event_date    date,
  event_time    text,
  location      text,
  status        text not null default 'draft'
                  check (status in ('draft', 'sent', 'approved', 'in_progress',
                                    'post_production', 'completed', 'cancelled')),
  deposit       integer not null default 0, -- tiền cọc (VND)
  note          text,
  client_token  text not null unique,       -- /c/[token]
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- RLS: owner (logged-in studio) + admin only. Public access is service-role.
alter table public.studio_contracts      enable row level security;

-- Contract line items (hạng mục tự nhập + đơn giá) ----------------------------
create table if not exists public.contract_items (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  name        text not null default '',
  description text,                         -- mô tả chi tiết hạng mục (không bắt buộc)
  qty         integer not null default 1,
  unit_price  integer not null default 0,   -- VND
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.contract_items        enable row level security;

-- Crew assigned to a contract (photographer / cameraman) + salary -------------
create table if not exists public.contract_crew (
  id           uuid primary key default gen_random_uuid(),
  contract_id  uuid not null references public.studio_contracts (id) on delete cascade,
  name         text not null default '',
  phone        text,                          -- crew identify themselves by phone
  role         text not null default 'photographer'
                 check (role in ('photographer', 'cameraman', 'makeup', 'hair',
                                 'assistant', 'editor', 'other')),
  salary       integer not null default 0,    -- lương theo hợp đồng (VND)
  status       text not null default 'pending'
                 check (status in ('pending', 'accepted', 'declined')),
  note         text,                          -- yêu cầu riêng gửi cho thợ này
  responded_at timestamptz,
  position     integer not null default 0,
  created_at   timestamptz not null default now()
);

alter table public.contract_crew         enable row level security;

-- Client requests to amend a contract -----------------------------------------
create table if not exists public.contract_edit_requests (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  message     text not null,
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

alter table public.contract_edit_requests enable row level security;

-- Studio crew roster (sổ thợ, quản lý theo SĐT) -------------------------------
create table if not exists public.studio_crew (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null default '',
  phone      text not null,
  role       text not null default 'photographer',
  note       text,
  created_at timestamptz not null default now(),
  unique (owner_id, phone)
);

alter table public.studio_crew           enable row level security;

-- Calendar notes / reminders (lịch ghi chú hợp đồng) --------------------------
create table if not exists public.studio_events (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  contract_id uuid references public.studio_contracts (id) on delete set null,
  title       text not null default '',
  event_date  date not null,
  event_time  text,
  note        text,
  remind      boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.studio_events         enable row level security;

-- Print / physical product orders per contract (album in, ảnh ép gỗ…).
create table if not exists public.contract_products (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  name        text not null default '',
  qty         integer not null default 1,
  cost        integer not null default 0,
  status      text not null default 'ordered' check (status in ('ordered', 'in_progress', 'done')),
  note        text,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.contract_products enable row level security;

-- Multi-option quote (báo giá nhiều phương án) — client picks one in the portal.
create table if not exists public.contract_quote_options (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  name        text not null default '',
  price       integer not null default 0,
  description text,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.contract_quote_options enable row level security;

-- Prepaid session packages / combo cards (thẻ buổi trả trước) per client.
create table if not exists public.studio_packages (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles (id) on delete cascade,
  client_name    text not null default '',
  client_phone   text,
  name           text not null default 'Thẻ buổi',
  total_sessions integer not null default 1,
  used_sessions  integer not null default 0,
  price          integer not null default 0,
  paid           boolean not null default false,
  note           text,
  created_at     timestamptz not null default now()
);

alter table public.studio_packages enable row level security;

-- Public price list / rate card (bảng giá gửi khách). Shared via booking_token.
create table if not exists public.studio_pricelist (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  list_key    text not null default 'cuoi',  -- 'cuoi' | 'dinh-hon' | custom
  name        text not null default '',
  price       integer not null default 0,
  unit        text,            -- e.g. "/ buổi", "/ giờ"
  category    text,
  description text,
  active      boolean not null default true,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.studio_pricelist enable row level security;

-- Saved message templates (mẫu tin nhắn) for quick copy into Zalo/Messenger/email.
create table if not exists public.message_templates (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  title      text not null default '',
  body       text not null default '',
  created_at timestamptz not null default now()
);

alter table public.message_templates enable row level security;

create table if not exists public.studio_bookings (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles (id) on delete cascade,
  name           text not null default '',
  phone          text not null default '',
  service        text,
  preferred_date date,
  note           text,
  status         text not null default 'new' check (status in ('new', 'handled', 'archived')),
  created_at     timestamptz not null default now()
);

alter table public.studio_bookings enable row level security;

-- Equipment roster (sổ thiết bị) + per-contract assignment (tránh trùng máy/lens).
create table if not exists public.studio_equipment (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null default '',
  category   text,
  note       text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.studio_equipment enable row level security;

create table if not exists public.contract_equipment (
  id           uuid primary key default gen_random_uuid(),
  contract_id  uuid not null references public.studio_contracts (id) on delete cascade,
  equipment_id uuid references public.studio_equipment (id) on delete set null,
  name         text not null default '',
  created_at   timestamptz not null default now()
);

alter table public.contract_equipment enable row level security;

-- Planned payment schedule (lịch thu nhiều đợt có ngày đến hạn). Separate from
-- contract_payments (actual receipts) — drives the "sắp đến hạn thu" reminder.
create table if not exists public.contract_payment_plan (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  label       text not null default 'Đợt thanh toán',
  amount      integer not null default 0,
  due_date    date,
  paid        boolean not null default false,
  paid_at     timestamptz,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.contract_payment_plan enable row level security;

-- ============================================================================
-- Studio notifications (chuông): events worth the studio's attention. Inserted
-- both by the owner's own client (RLS) and the service role (client/crew portals).
-- ============================================================================
create table if not exists public.studio_notifications (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  contract_id uuid references public.studio_contracts (id) on delete cascade,
  kind        text not null default 'info',  -- signed | edit_request | crew_accepted | crew_declined | review | payment
  message     text not null default '',
  read        boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table public.studio_notifications enable row level security;

-- Per-contract checklist (đặt cọc, chụp, chọn ảnh, retouch, in album, giao…).
create table if not exists public.contract_tasks (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  label       text not null default '',
  done        boolean not null default false,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.contract_tasks enable row level security;

-- Reusable contract templates (mẫu hợp đồng): a named set of line items + terms.
create table if not exists public.contract_templates (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null default 'Mẫu',
  shoot_type text not null default 'photo' check (shoot_type in ('photo', 'video', 'both', 'psc', 'makeup', 'rental', 'prewedding', 'wedding', 'other')),
  note       text,
  created_at timestamptz not null default now()
);

alter table public.contract_templates      enable row level security;

create table if not exists public.contract_template_items (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.contract_templates (id) on delete cascade,
  name        text not null default '',
  qty         integer not null default 1,
  unit_price  integer not null default 0,
  position    integer not null default 0
);

alter table public.contract_template_items enable row level security;

-- Crew busy/unavailable days (keyed by phone — crew have no login). Crew add
-- these via the public portal (service role); studios read them to avoid
-- double-booking. Low-sensitivity scheduling info → readable by any studio.
create table if not exists public.crew_unavailable (
  id         uuid primary key default gen_random_uuid(),
  phone      text not null,
  date       date not null,
  note       text,
  created_at timestamptz not null default now(),
  unique (phone, date)
);

alter table public.crew_unavailable enable row level security;

-- Ca công ty của thợ freelancer (Hòa Phát A/B/C). Chỉ nhớ thợ thuộc ca nào; các
-- ca cụ thể được TÍNH lúc hiển thị (src/lib/crew-shift.ts), không sinh sẵn dòng.
create table if not exists public.crew_shift_plan (
  phone      text primary key,
  company    text not null default 'hoa_phat',
  shift      text not null check (shift in ('A', 'B', 'C')),
  updated_at timestamptz not null default now()
);

alter table public.crew_shift_plan enable row level security;

-- Payments collected from the client (deposit / installments / final).
create table if not exists public.contract_payments (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  amount      integer not null default 0,   -- VND
  method      text,                          -- 'cash' | 'transfer' | ...
  kind        text not null default 'installment'
                check (kind in ('deposit', 'installment', 'final', 'other')),
  note        text,
  paid_at     date not null default current_date,
  created_at  timestamptz not null default now()
);

alter table public.contract_payments enable row level security;

-- Client-submitted payment proof images (uploaded via the public contract portal).
create table if not exists public.contract_client_proofs (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  url         text not null,
  note        text,
  uploaded_at timestamptz not null default now()
);

alter table public.contract_client_proofs enable row level security;

-- Misc studio expenses (chi phí khác ngoài lương) for the monthly report.
create table if not exists public.studio_expenses (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  title      text not null default '',
  amount     integer not null default 0,    -- VND
  category   text,                           -- 'equipment' | 'rent' | 'marketing' | ...
  note       text,
  spent_at   date not null default current_date,
  created_at timestamptz not null default now()
);

alter table public.studio_expenses   enable row level security;

-- Studio-defined service types (loại dịch vụ) with their own contract clauses.
-- Picking a service in a contract/quote loads that service's clauses.
create table if not exists public.studio_services (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null default 'Dịch vụ',
  clauses    text not null default '',
  position   integer not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.studio_services enable row level security;

-- ============================================================================
-- Site builder (multi-tenant portfolio sites on <sub>.vieetjk.com)
-- ============================================================================
-- One public site per account (photographer / studio plans).
create table if not exists public.sites (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null unique references public.profiles (id) on delete cascade,
  subdomain     text unique,                 -- <subdomain>.vieetjk.com
  custom_domain text unique,                 -- phase 2 (studio)
  template      text not null default 'classic',
  theme         jsonb not null default '{}'::jsonb,   -- { accent, bg, font, ... }
  seo           jsonb not null default '{}'::jsonb,   -- { title, description, og_image }
  published     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.sites enable row level security;

-- Ordered content blocks that make up a site (the drag-and-drop builder model).
create table if not exists public.site_blocks (
  id          uuid primary key default gen_random_uuid(),
  site_id     uuid not null references public.sites (id) on delete cascade,
  type        text not null,                 -- hero | gallery | about | pricing | testimonials | contact | gap | ...
  position    integer not null default 0,
  visible     boolean not null default true,
  config      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

alter table public.site_blocks enable row level security;

-- ============================================================================
-- Album Designer — album đã lưu (thiết kế dàn trang để in)
-- Mỗi bản là một cuốn album: khổ + bộ mẫu + danh sách spread (jsonb) + link
-- folder Drive để nạp lại thư viện ảnh. Studio (và nhân viên) sửa album của mình.
-- ============================================================================
create table if not exists public.album_designs (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null default 'Album chưa đặt tên',
  size        jsonb not null default '{}'::jsonb,   -- { name, w, h }
  tpl         jsonb not null default '{}'::jsonb,   -- { id, name, page, ink, font }
  spreads     jsonb not null default '[]'::jsonb,   -- Spread[]
  folder      text,                                 -- link folder Drive (nạp lại thư viện)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.album_designs enable row level security;

-- ============================================================================
-- Customer quotes (báo giá gửi khách trước khi ký hợp đồng)
-- Studio creates a quote with line items, shares a public /q/[token] link.
-- Client can check/uncheck optional items, request adjustments, or accept.
-- On accept, the studio one-clicks "Tạo hợp đồng" to spawn a studio_contracts
-- row + contract_items copied from the selected quote items.
-- ============================================================================
create table if not exists public.studio_quotes (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  code            text,                                -- BG-2026-001
  title           text not null default 'Báo giá',
  client_name     text,
  client_phone    text,
  client_email    text,
  event_date      date,
  location        text,
  intro           text,                                -- lời mở đầu / lời chào khách
  note            text,                                -- ghi chú nội bộ studio
  deposit_percent integer not null default 30,         -- gợi ý cọc khi chuyển sang HĐ
  status          text not null default 'draft'
                    check (status in ('draft','sent','viewed','adjust_requested','accepted','converted','expired','cancelled')),
  client_token    text not null unique,                -- /q/[token]
  expires_at      timestamptz,
  contract_id     uuid references public.studio_contracts (id) on delete set null,
  viewed_at       timestamptz,
  accepted_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table public.studio_quotes enable row level security;

-- Quote line items. is_optional=false items are required (client can't deselect).
create table if not exists public.quote_items (
  id           uuid primary key default gen_random_uuid(),
  quote_id     uuid not null references public.studio_quotes (id) on delete cascade,
  name         text not null default '',
  description  text,
  qty          integer not null default 1,
  unit_price   integer not null default 0,             -- VND
  is_optional  boolean not null default true,          -- false = bắt buộc
  selected     boolean not null default true,          -- client's pick
  position     integer not null default 0,
  created_at   timestamptz not null default now()
);

alter table public.quote_items enable row level security;

-- Client-submitted adjustment requests on a quote (chat-style messages).
create table if not exists public.quote_adjustments (
  id         uuid primary key default gen_random_uuid(),
  quote_id   uuid not null references public.studio_quotes (id) on delete cascade,
  author     text not null default 'client' check (author in ('client','studio')),
  message    text not null,
  resolved   boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.quote_adjustments enable row level security;

-- ============================================================================
-- Affiliate / referral system
-- ============================================================================

-- Each user gets one affiliate code (generated on demand).
create table if not exists public.affiliate_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  code        text not null unique,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

alter table public.affiliate_codes enable row level security;

-- Commission records: created when a referred user buys a plan.
create table if not exists public.affiliate_commissions (
  id                  uuid primary key default gen_random_uuid(),
  referrer_id         uuid not null references public.profiles(id) on delete cascade,
  referred_user_id    uuid references public.profiles(id) on delete set null,
  referred_email      text,
  plan                text not null,
  cycle               text not null default 'month',
  sale_amount         bigint not null default 0,  -- VND
  commission_pct      int not null default 0,      -- %
  commission_amount   bigint not null default 0,   -- VND
  status              text not null default 'pending', -- pending | paid | cancelled
  upgrade_request_id  uuid,
  note                text,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);

alter table public.affiliate_commissions enable row level security;

-- ============================================================================
-- THIỆP CƯỚI ONLINE (online wedding invitation) — see supabase/wedding_invitations.sql
-- A free gift attached to a wedding contract. Studio creates a draft; the
-- client edits via a token link (no account); guests view at thiep.<domain>/<slug>.
-- ============================================================================
create table if not exists public.wedding_invitations (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  slug         text not null unique,
  edit_token   text not null unique,
  template     text not null default 'classic',
  config       jsonb not null default '{}'::jsonb,
  published    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.wedding_invitations enable row level security;

create table if not exists public.wedding_rsvps (
  id            uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.wedding_invitations (id) on delete cascade,
  guest_name    text not null default '',
  side          text not null default 'both' check (side in ('groom', 'bride', 'both')),
  attending     boolean not null default true,
  num_guests    integer not null default 1,
  wish          text,
  created_at    timestamptz not null default now()
);

alter table public.wedding_rsvps enable row level security;

-- ============================================================================
-- TRANG LOVE STORY — see supabase/story_pages.sql
-- ============================================================================
create table if not exists public.story_pages (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  slug         text not null unique,
  edit_token   text not null unique,
  config       jsonb not null default '{}'::jsonb,
  published    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.story_pages enable row level security;

create table if not exists public.story_wishes (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references public.story_pages (id) on delete cascade,
  guest_name text not null default '',
  wish       text not null default '',
  created_at timestamptz not null default now()
);

alter table public.story_wishes enable row level security;

-- app-created folder id for guest uploads

create table if not exists public.story_uploads (
  id            uuid primary key default gen_random_uuid(),
  story_id      uuid not null references public.story_pages (id) on delete cascade,
  drive_file_id text not null,
  name          text not null default '',
  is_video      boolean not null default false,
  guest_name    text not null default '',
  approved      boolean not null default true,
  created_at    timestamptz not null default now()
);

alter table public.story_uploads enable row level security;

-- ─── MStudo Desktop (client Windows) ──────────────────────────────────────────
-- Thiết bị đã đăng ký của chủ studio — tối đa 2 máy hoạt động / tài khoản.
create table if not exists public.desktop_devices (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  name         text not null default '',          -- tên máy (VD: PC-Studio-01)
  token_hash   text not null unique,              -- sha256 của token thiết bị (token chỉ trả về 1 lần)
  app_version  text,
  last_sync_at timestamptz,                       -- lần đồng bộ cuối
  revoked_at   timestamptz,                       -- null = đang hoạt động
  created_at   timestamptz not null default now()
);

alter table public.desktop_devices enable row level security;

-- ─── MStudo Desktop · Đồng bộ ảnh/video hợp đồng lên Google Drive ─────────────
-- Khi hợp đồng ĐÃ KÝ, client tạo cây thư mục trên máy + trên Drive studio rồi tải
-- lên (1 chiều). "JPG Goc" → album chọn ảnh; "File ChinhSua" → gallery giao khách.
-- Refresh token của studio là BÍ MẬT → bảng riêng, RLS bật, KHÔNG cấp quyền cho
-- anon/authenticated (chỉ service-role ở API server đọc/ghi).
create table if not exists public.studio_drive (
  owner_id         uuid primary key references public.profiles (id) on delete cascade,
  refresh_token    text,        -- OAuth Google Drive của studio (scope drive.file) — CHỈ SERVER
  root_folder_id   text,        -- thư mục gốc app tạo trong Drive studio (studio có thể tự kéo đi nơi khác — vẫn nhận theo ID)
  root_folder_name text,        -- tên thư mục gốc studio đặt (null → "MStudo")
  folder_template  jsonb,       -- mẫu thư mục con mặc định (null → mặc định trong mã)
  connected_at     timestamptz,
  updated_at       timestamptz not null default now()
);

alter table public.studio_drive enable row level security;

-- ─── Google Drive của ADMIN (lưu nội dung người dùng) — refresh token BÍ MẬT ───
-- Tách khỏi site_settings (bảng có policy đọc công khai). RLS bật + revoke → chỉ
-- service-role (API server) đọc/ghi được. Xem src/lib/mstudo-drive.ts.
create table if not exists public.admin_drive (
  id            int primary key default 1 check (id = 1),
  refresh_token text,
  folder_id     text,
  updated_at    timestamptz not null default now()
);

alter table public.admin_drive enable row level security;

-- ─── Tự động nhắn tin Zalo (per-studio) — CHỈ gói `studio` ──────────────────
-- Xem supabase/migrations/studio_zalo.sql. Token OA + phiên cá nhân là BÍ MẬT →
-- RLS bật + REVOKE anon/authenticated (chỉ service-role đọc/ghi). Phiên cá nhân
-- còn được mã hoá AES-256-GCM (src/lib/zalo/crypto.ts).
create table if not exists public.studio_zalo (
  owner_id             uuid primary key references public.profiles (id) on delete cascade,
  channel              text not null default 'personal' check (channel in ('oa', 'personal')),
  display_name         text,
  status               text not null default 'disconnected'
                         check (status in ('disconnected', 'connected', 'expired', 'error')),
  oa_id                text,
  oa_access_token      text,
  oa_access_expires_at timestamptz,
  oa_refresh_token     text,
  personal_session     text,
  personal_self        jsonb,
  auto_events          jsonb not null default '{}'::jsonb,
  last_error           text,
  connected_at         timestamptz,
  updated_at           timestamptz not null default now()
);

alter table public.studio_zalo enable row level security;

create table if not exists public.zalo_messages (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  channel      text not null default 'personal',
  audience     text,
  to_phone     text,
  to_uid       text,
  to_name      text,
  body         text not null default '',
  template_id  text,
  kind         text,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  status       text not null default 'pending'
                 check (status in ('pending', 'sent', 'failed', 'skipped')),
  error        text,
  attempts     int not null default 0,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);

alter table public.zalo_messages enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ push_subscriptions.sql — Web Push (thông báo đẩy)
-- ══════════════════════════════════════════════════════════════════════════

-- Web Push subscriptions. Run this in Supabase → SQL Editor.
create table if not exists push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null,          -- the studio owner who receives notifications
  user_id     uuid not null,          -- the device's logged-in user (owner or staff)
  endpoint    text not null unique,   -- unique per device/browser
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz default now()
);

-- Writes go through the service-role key (server API routes), so RLS can stay
-- enabled with no public policies — clients never touch this table directly.
alter table push_subscriptions enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ wedding_invitations.sql — Thiệp cưới online
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- THIỆP CƯỚI ONLINE (online wedding invitation)
-- A free gift attached to a wedding contract. The studio creates a draft from
-- the contract; the client edits it via a token link (no account, like /c/),
-- and guests view it at thiep.<domain>/<slug>.
--
-- Run this in the Supabase SQL editor (it is also folded into schema.sql).
-- ============================================================================

create table if not exists public.wedding_invitations (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  slug         text not null unique,            -- thiep.<domain>/<slug>
  edit_token   text not null unique,            -- /thiep/sua/<edit_token> (client edits, no login)
  template     text not null default 'classic',
  config       jsonb not null default '{}'::jsonb,  -- toàn bộ nội dung thiệp (xem WeddingConfig)
  published    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.wedding_invitations enable row level security;

-- Guest RSVPs (khách mời xác nhận tham dự + lời chúc). Written by the public
-- page via the service-role API; read by the studio/owner.
create table if not exists public.wedding_rsvps (
  id            uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.wedding_invitations (id) on delete cascade,
  guest_name    text not null default '',
  side          text not null default 'both' check (side in ('groom', 'bride', 'both')),
  attending     boolean not null default true,
  num_guests    integer not null default 1,
  wish          text,                            -- lời chúc
  created_at    timestamptz not null default now()
);

alter table public.wedding_rsvps enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ story_pages.sql — Trang Love Story
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- TRANG LOVE STORY (wedding story / share page)
-- A studio gift like the wedding invitation, but Instagram-style: photos & video
-- come from a Google Drive FOLDER the couple provides (read-only), the couple
-- edits the content, guests view + leave wishes. QR/print reuse the invite flow.
--
-- Run in the Supabase SQL editor (also folded into schema.sql).
-- ============================================================================

create table if not exists public.story_pages (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  slug         text not null unique,          -- thiep.<domain>/story/<slug> (or /story/<slug>)
  edit_token   text not null unique,          -- /story/sua/<edit_token> (client edits, no login)
  config       jsonb not null default '{}'::jsonb,  -- xem StoryConfig (drive_folder, video, story…)
  published    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.story_pages enable row level security;

-- Guest wishes (lời chúc) — written by the public page via the service-role API.
create table if not exists public.story_wishes (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references public.story_pages (id) on delete cascade,
  guest_name text not null default '',
  wish       text not null default '',
  created_at timestamptz not null default now()
);

alter table public.story_wishes enable row level security;

-- app-created folder id for guest uploads

create table if not exists public.story_uploads (
  id            uuid primary key default gen_random_uuid(),
  story_id      uuid not null references public.story_pages (id) on delete cascade,
  drive_file_id text not null,                 -- file id trên Drive của cặp đôi
  name          text not null default '',
  is_video      boolean not null default false,
  guest_name    text not null default '',
  approved      boolean not null default true, -- tự duyệt; cặp đôi có thể gỡ trong trình sửa
  created_at    timestamptz not null default now()
);

alter table public.story_uploads enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/admin_drive.sql — Vá bảo mật: tách refresh_token Drive của admin
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VÁ BẢO MẬT — di chuyển refresh_token Google Drive của admin ra khỏi
-- site_settings (bảng có policy đọc CÔNG KHAI using(true) → anon bằng anon key có
-- thể đọc được token) sang bảng riêng public.admin_drive chỉ service-role.
-- Đồng thời khóa quyền đọc công khai của album_shares (chống duyệt token share).
-- Chạy trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
-- ============================================================================

create table if not exists public.admin_drive (
  id            int primary key default 1 check (id = 1),
  refresh_token text,
  folder_id     text,
  updated_at    timestamptz not null default now()
);

alter table public.admin_drive enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_designs.sql — Thiết kế Album
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Album Designer — bảng lưu album đã thiết kế. Chạy trên Supabase SQL Editor.
-- An toàn khi chạy lại (idempotent).
-- ============================================================================
create table if not exists public.album_designs (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null default 'Album chưa đặt tên',
  size        jsonb not null default '{}'::jsonb,
  tpl         jsonb not null default '{}'::jsonb,
  spreads     jsonb not null default '[]'::jsonb,
  folder      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.album_designs enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_schedule.sql — Lịch thợ (phải chạy TRƯỚC crew_profile_show)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Ca công ty của thợ freelancer (Hòa Phát: 3 ca A/B/C).
--
-- KHÔNG lưu từng ca vào lịch — chu kỳ là công thức thuần tuý (xem
-- src/lib/crew-shift.ts) nên chỉ cần nhớ thợ thuộc ca nào, còn lịch thì tính ra
-- lúc hiển thị. Nhờ vậy lịch đúng ở mọi tháng, quá khứ lẫn tương lai, mà không
-- phải sinh sẵn dòng nào.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.crew_shift_plan (
  phone      text primary key,
  company    text not null default 'hoa_phat',
  shift      text not null check (shift in ('A', 'B', 'C')),
  updated_at timestamptz not null default now()
);

alter table public.crew_shift_plan enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_profile_show.sql — Hồ sơ thợ & thông tin show
-- ══════════════════════════════════════════════════════════════════════════

-- 5) Tài khoản nhẹ của thợ: giữ token feed lịch (.ics) để thợ tự đăng ký vào
--    Google Calendar. Không OAuth, không tài khoản — thợ chỉ có số điện thoại.
create table if not exists public.crew_account (
  phone          text primary key,
  calendar_token text unique,
  created_at     timestamptz not null default now()
);

alter table public.crew_account enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/rental.sql — Phòng váy: kho trang phục & đơn thuê
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- RENTAL MODULE (Thuê đồ) — quản lý kho trang phục (váy cưới, vest, áo dài,
-- phụ kiện) và đơn cho thuê. Theo pattern studio_*: owner_id + RLS owner/admin.
-- Mọi thao tác đăng nhập đi qua RLS; đơn thuê liên kết tùy chọn với hợp đồng.
-- Chạy 1 lần trong Supabase SQL Editor.
-- ============================================================================

-- Kho trang phục -------------------------------------------------------------
create table if not exists public.rental_items (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  name          text not null default '',
  category      text not null default 'dress'
                  check (category in ('dress', 'vest', 'ao_dai', 'accessory', 'other')),
  code          text,                          -- mã sản phẩm (SKU)
  size          text,
  color         text,
  rental_price  integer not null default 0,    -- giá thuê / lần (VND)
  deposit       integer not null default 0,    -- tiền cọc (VND)
  quantity      integer not null default 1,    -- số lượng sở hữu
  cover_url     text,                          -- ảnh minh hoạ
  status        text not null default 'available'
                  check (status in ('available', 'maintenance', 'retired')),
  note          text,
  created_at    timestamptz not null default now()
);

-- RLS: owner (studio đăng nhập) + admin.
alter table public.rental_items       enable row level security;

-- Đơn thuê -------------------------------------------------------------------
create table if not exists public.rental_orders (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  contract_id   uuid references public.studio_contracts (id) on delete set null,
  client_name   text not null default '',
  client_phone  text,
  pickup_date   date,                          -- ngày nhận
  return_date   date,                          -- ngày trả (hẹn)
  returned_at   date,                          -- ngày trả thực tế (null = chưa trả)
  total_price   integer not null default 0,    -- tổng tiền thuê (VND)
  deposit_paid  integer not null default 0,    -- cọc đã thu (VND)
  status        text not null default 'booked'
                  check (status in ('booked', 'picked_up', 'returned', 'overdue', 'canceled')),
  note          text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.rental_orders      enable row level security;

-- Dòng đơn thuê (nối đơn ↔ trang phục) ---------------------------------------
create table if not exists public.rental_order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.rental_orders (id) on delete cascade,
  item_id    uuid references public.rental_items (id) on delete set null,
  name       text not null default '',         -- snapshot tên món (giữ khi item bị xoá)
  price      integer not null default 0,        -- giá tại thời điểm thuê (VND)
  qty        integer not null default 1,
  created_at timestamptz not null default now()
);

alter table public.rental_order_items enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/site_views.sql — Đếm lượt xem website studio
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — Đếm lượt xem website studio (mỗi ngày một dòng).
--
-- Studio đang không biết trang mình có ai vào. Bảng này giữ số lượt xem theo
-- NGÀY cho từng site (không lưu IP, không theo dõi cá nhân — chỉ đếm).
-- Chỉ service-role (API server) được GHI; chủ studio ĐỌC số của site mình.
-- Chạy được nhiều lần (idempotent).
-- ============================================================================

create table if not exists public.site_views (
  site_id uuid not null references public.sites (id) on delete cascade,
  day     date not null default current_date,
  views   integer not null default 0,
  primary key (site_id, day)
);

alter table public.site_views enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_drive_sync.sql — Đồng bộ Google Drive cho hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo Desktop · Đồng bộ ảnh/video hợp đồng lên Google Drive của studio
-- Chạy trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
--
-- Mô hình: khi hợp đồng ĐÃ KÝ, client MStudo Desktop tạo cây thư mục trên máy
-- (Photo/{JPG Goc,Raw,File ChinhSua}, Video/{Video Goc,Video HoanThien}), tạo
-- cây thư mục tương ứng trên Google Drive của studio rồi TẢI LÊN (1 chiều).
-- "JPG Goc" tự thành album chọn ảnh, "File ChinhSua" tự thành gallery giao khách.
--
-- Refresh token của studio là BÍ MẬT → để trong bảng RIÊNG, RLS bật, KHÔNG cấp
-- quyền cho anon/authenticated (chỉ service-role ở API server đọc/ghi được).
-- ============================================================================

create table if not exists public.studio_drive (
  owner_id         uuid primary key references public.profiles (id) on delete cascade,
  refresh_token    text,        -- OAuth Google Drive của studio (scope drive.file) — CHỈ SERVER
  root_folder_id   text,        -- thư mục gốc do app tạo trong Drive studio (studio có thể tự kéo đi nơi khác — vẫn nhận theo ID)
  root_folder_name text,        -- tên thư mục gốc studio đặt (null → "MStudo")
  folder_template  jsonb,       -- mẫu thư mục con mặc định (null → mặc định trong mã)
  connected_at     timestamptz,
  updated_at       timestamptz not null default now()
);

alter table public.studio_drive enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_zalo.sql — Tự động nhắn Zalo theo từng studio
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — Tự động nhắn tin Zalo (per-studio). CHỈ dành cho gói `studio`.
--
-- Mỗi studio tự KẾT NỐI kênh Zalo của họ (giống studio_drive):
--   • channel = 'oa'       → Official Account (chính thống): gửi ZNS / tin OA.
--   • channel = 'personal' → tài khoản Zalo cá nhân (đăng nhập QR, dùng zca-js).
--
-- Token OA + phiên đăng nhập cá nhân là BÍ MẬT → bảng riêng, RLS bật + REVOKE mọi
-- quyền của anon/authenticated ⇒ CHỈ service-role (API server) đọc/ghi được.
-- Phiên cá nhân còn được mã hoá AES-256-GCM trước khi lưu (src/lib/zalo/crypto.ts).
-- Chạy được nhiều lần (idempotent).
-- ============================================================================

create table if not exists public.studio_zalo (
  owner_id             uuid primary key references public.profiles (id) on delete cascade,
  channel              text not null default 'personal' check (channel in ('oa', 'personal')),
  display_name         text,                 -- tên OA / tên tài khoản cá nhân (hiển thị trong UI)
  status               text not null default 'disconnected'
                         check (status in ('disconnected', 'connected', 'expired', 'error')),

  -- ── Kênh OA (chính thống) — ZNS / tin OA ─────────────────────────────────
  oa_id                text,
  oa_access_token      text,
  oa_access_expires_at timestamptz,
  oa_refresh_token     text,

  -- ── Kênh cá nhân (zca-js) — { cookie, imei, userAgent } đã MÃ HOÁ ────────
  personal_session     text,                 -- ciphertext AES-256-GCM, KHÔNG bao giờ lưu thô
  personal_self        jsonb,                -- { id, name, avatar } của tài khoản đã đăng nhập

  -- ── Cấu hình tự động gửi theo mốc vòng đời hợp đồng ──────────────────────
  -- { "<event_key>": { "client": true, "crew": false, "templateId": "..." }, ... }
  auto_events          jsonb not null default '{}'::jsonb,

  last_error           text,
  connected_at         timestamptz,
  updated_at           timestamptz not null default now()
);

alter table public.studio_zalo enable row level security;

-- ── Hàng đợi + nhật ký tin Zalo đã gửi ─────────────────────────────────────
-- Chủ studio ĐỌC được tin của mình (hiển thị lịch sử); chỉ service-role GHI
-- (việc gửi luôn chạy phía máy chủ).
create table if not exists public.zalo_messages (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  channel      text not null default 'personal',
  audience     text,                          -- 'client' | 'crew' | null
  to_phone     text,
  to_uid       text,                          -- Zalo user id đã phân giải (nếu có)
  to_name      text,
  body         text not null default '',
  template_id  text,                          -- template ZNS đã dùng (nếu là OA)
  kind         text,                          -- mốc vòng đời: booking_confirm, shoot_reminder, …
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  status       text not null default 'pending'
                 check (status in ('pending', 'sent', 'failed', 'skipped')),
  error        text,
  attempts     int not null default 0,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);

alter table public.zalo_messages enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/website_chat_config.sql — Cấu hình chatbox website
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — Cấu hình chatbox tư vấn website (mỗi studio tự chỉnh câu trả lời).
--
-- Chủ studio gõ lời chào + kiến thức/FAQ/luật riêng trong dashboard → lưu ở đây.
-- API chat đọc (service-role) và ghép vào system prompt để bot trả lời theo ý.
-- Chủ studio đọc/ghi cấu hình CỦA MÌNH (RLS). Chạy được nhiều lần (idempotent).
-- ============================================================================

create table if not exists public.website_chat_config (
  owner_id      uuid primary key references public.profiles (id) on delete cascade,
  -- Lời chào mở đầu (để trống → dùng mặc định trong code).
  greeting      text,
  -- Kiến thức / FAQ / chính sách / giọng văn / luật riêng — văn bản tự do.
  instructions  text,
  updated_at    timestamptz not null default now()
);

alter table public.website_chat_config enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/website_leads.sql — Lead & hội thoại từ chatbox
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — Lead & hội thoại từ chatbox tư vấn trên website (vieetjk.com).
--
-- Khách nhắn qua chatbox → khi để lại SĐT (tự nhập hoặc bot xin được) thì lưu
-- một "lead" kèm toàn bộ hội thoại. Chủ studio xem trong dashboard và được báo
-- qua Zalo. Chỉ service-role (API server) GHI; chủ studio ĐỌC/cập nhật của mình.
-- Chạy được nhiều lần (idempotent).
-- ============================================================================

create table if not exists public.website_leads (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  source      text not null default 'vieetjk',       -- nguồn (site nào)
  session_id  text,                                   -- gom các tin cùng 1 phiên chat
  name        text,
  phone       text,
  interest    text,                                   -- khách quan tâm gì (tóm tắt)
  -- Toàn bộ hội thoại: [{ role: 'user'|'assistant', content: '...' }, ...]
  transcript  jsonb not null default '[]'::jsonb,
  status      text not null default 'new'
                check (status in ('new', 'contacted', 'closed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.website_leads enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_dislikes.sql — Ảnh khách 'không thích' trong album chọn ảnh
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Ảnh khách KHÔNG THÍCH trong album chọn ảnh.
-- Khách bấm "không thích" → ảnh bị ẩn khỏi lưới chọn và chuyển sang tab riêng;
-- studio xem danh sách đó rồi xoá thẳng các file trên link Drive gốc nếu khách
-- yêu cầu.
--
-- Bảng RIÊNG (không gộp vào public.selections) để danh sách "khách chọn" dùng ở
-- công cụ Lọc ảnh / ZIP / thông báo không bao giờ lẫn ảnh bị loại.
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================
create table if not exists public.dislikes (
  id           uuid primary key default gen_random_uuid(),
  album_id     uuid not null references public.albums (id) on delete cascade,
  photo_id     uuid not null references public.photos (id) on delete cascade,
  photo_name   text not null default '',
  session_id   text not null,
  client_note  text,           -- lý do khách không thích (tuỳ chọn)
  created_at   timestamptz not null default now(),
  unique (album_id, photo_id, session_id)
);

-- RLS: chủ album (và admin) đọc/ghi; khách ghi qua service role trong API route.
alter table public.dislikes enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/referral_deposit.sql — Khách giới thiệu khách · đặt cọc giữ ngày (chạy sau lifecycle_followup)
-- ══════════════════════════════════════════════════════════════════════════

-- ── 3) Sổ giới thiệu ───────────────────────────────────────────────────────
create table if not exists public.studio_referrals (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  -- Người giới thiệu: khách CŨ của chính studio này. Lưu cả tên đã biết lúc đó
  -- để sổ vẫn đọc được nếu sau này hợp đồng cũ bị xoá.
  referrer_phone  text not null default '',
  referrer_name   text,
  -- Khách mới.
  referred_phone  text not null default '',
  referred_name   text,
  booking_id      uuid references public.studio_bookings (id) on delete set null,
  -- Hợp đồng chốt được từ lời giới thiệu này (nếu có). Chốt hợp đồng mới là mốc
  -- đáng thưởng, chứ không phải chỉ gửi yêu cầu đặt lịch.
  contract_id     uuid references public.studio_contracts (id) on delete set null,
  reward_amount   integer not null default 0,
  -- pending   — chờ khách mới chốt hợp đồng
  -- earned    — đã chốt, tới lúc tặng thưởng
  -- granted   — studio đã tặng xong
  -- cancelled — không thành (khách huỷ, trùng khách cũ…)
  status          text not null default 'pending'
                    check (status in ('pending', 'earned', 'granted', 'cancelled')),
  note            text,
  created_at      timestamptz not null default now(),
  granted_at      timestamptz
);

alter table public.studio_referrals enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_appointments.sql — Lịch studio: lịch trang điểm / thử đồ / tư vấn, phòng & nguồn lực
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LỊCH STUDIO — lịch trang điểm / thử đồ / chụp pre-wedding / tư vấn
--
-- Vì sao là bảng MỚI chứ không nhồi thêm vào `studio_events`:
--   `studio_events` là "mốc thời gian của hợp đồng" (ngày đãi trước, ngày cưới…)
--   — mỗi dòng chỉ có ngày + giờ + ghi chú, không có người phụ trách, không có
--   phòng, không có check-in. Lịch studio cần đủ 4 thứ đó để xếp ekip và cảnh
--   báo trùng lịch, nên nó là một MODEL riêng. `studio_events` giữ nguyên nhiệm
--   vụ cũ; cả hai cùng hiện trên màn Lịch làm việc.
--
-- Cùng một bảng phục vụ BA màn (bản thiết kế "Cổng nhân viên & khách hàng"):
--   /dashboard/studio/schedule — lịch tuần cấp studio
--   /staff                     — lịch hôm nay của người được phân công
--   /portal/<client_token>     — lịch trình khách xem (chỉ dòng client_visible)
--
-- Chạy 1 lần trong Supabase SQL Editor (idempotent, chạy lại vẫn an toàn).
-- ============================================================================

create table if not exists public.studio_appointments (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  contract_id   uuid references public.studio_contracts (id) on delete set null,

  -- Loại lịch — quyết định màu/nhãn/icon ở cả ba màn (xem APPOINTMENT_KIND_META
  -- trong src/lib/appointments.ts). 'pre' = chụp pre-wedding, 'shoot' = buổi
  -- chụp/quay khác, để lịch studio dùng chung được với hợp đồng thường.
  kind          text not null default 'makeup'
                  check (kind in ('makeup', 'fitting', 'pre', 'consult', 'shoot', 'delivery', 'other')),
  title         text not null default '',
  appt_date     date not null,
  -- Giờ lưu dạng text 'HH:MM' — GIỐNG studio_contracts.event_time và
  -- studio_events.event_time, để mọi màn định dạng giờ theo một cách duy nhất.
  start_time    text,
  end_time      text,
  duration_min  integer,

  location      text,
  -- Phòng / nguồn lực chiếm dụng (Phòng trang điểm 1, Phòng váy tầng 2, Phim
  -- trường…). Lưu TÊN chứ không phải khoá ngoại: studio đổi tên phòng thì lịch
  -- cũ vẫn đọc được, và phòng là danh sách rất ngắn do studio tự khai.
  room          text,

  -- Người phụ trách. Hai đường vì studio có hai loại người làm:
  --   crew_id  → sổ thợ freelancer (studio_crew, không có tài khoản đăng nhập)
  --   staff_id → nhân viên có tài khoản (profiles.studio_owner_id = owner_id)
  -- crew_name giữ tên đã hiển thị để lịch cũ không trống khi thợ bị xoá khỏi sổ.
  crew_id       uuid references public.studio_crew (id) on delete set null,
  staff_id      uuid references public.profiles (id) on delete set null,
  crew_name     text,

  client_name   text,
  client_phone  text,

  status        text not null default 'scheduled'
                  check (status in ('scheduled', 'checked_in', 'done', 'cancelled')),
  checked_in_at timestamptz,
  done_at       timestamptz,
  note          text,

  -- Khách có thấy mốc này trên cổng khách hàng không. Lịch nội bộ (họp ekip,
  -- giữ phòng) đặt false để cổng khách khỏi hiện thứ không liên quan tới họ.
  client_visible boolean not null default true,
  position      integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.studio_appointments enable row level security;

-- ============================================================================
-- PHÒNG & NGUỒN LỰC — danh sách phòng để lịch studio vẽ thanh công suất
--
-- `capacity_week` = số buổi phòng nhận được trong MỘT TUẦN. Thanh công suất =
-- số lịch đã xếp / capacity_week, nên studio tự quyết mức nào là "đầy" thay vì
-- code đoán hộ.
-- ============================================================================

create table if not exists public.studio_rooms (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  name          text not null default '',
  -- Loại phòng: gợi ý loại lịch nào nên xếp vào đây (chỉ để lọc/gợi ý, không chặn).
  kind          text not null default 'other'
                  check (kind in ('makeup', 'fitting', 'studio', 'meeting', 'other')),
  capacity_week integer not null default 10,
  note          text,
  active        boolean not null default true,
  position      integer not null default 0,
  created_at    timestamptz not null default now()
);

alter table public.studio_rooms enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_branches.sql — Chi nhánh studio: nhiều cơ sở trong một tài khoản (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHI NHÁNH STUDIO — nhiều cơ sở trong CÙNG một tài khoản
--
-- Studio lớn có 2–5 cơ sở: mỗi nơi một ê-kíp, một phòng chụp, một sổ thu chi,
-- nhưng CHUNG một tài khoản, chung bảng giá, chung thư viện album. Vì vậy chi
-- nhánh là một CHIỀU PHÂN LOẠI thêm vào dữ liệu sẵn có, KHÔNG phải một tài
-- khoản studio thứ hai: không nhân bản bảng nào, chỉ thêm cột `branch_id`.
--
-- Hệ quả quan trọng: `branch_id` LUÔN cho phép NULL, nghĩa là "chưa gán chi
-- nhánh". Studio một cơ sở (đa số) không khai chi nhánh nào thì mọi dòng đều
-- NULL và mọi màn hoạt động y như trước — tính năng này không được phép làm
-- studio đang chạy phải đi gán lại dữ liệu cũ.
--
-- Chạy 1 lần trong Supabase SQL Editor (idempotent, chạy lại vẫn an toàn).
-- ============================================================================

create table if not exists public.studio_branches (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null default '',
  -- Mã ngắn studio tự đặt (Q1, GV, HN…) — hiện trên chip chi nhánh ở chỗ chật
  -- và dùng làm tiền tố mã hợp đồng nếu studio muốn.
  code        text,
  address     text,
  phone       text,
  -- Người quản lý cơ sở: một tài khoản nhân viên của chính studio này. Xoá tài
  -- khoản đó thì chi nhánh vẫn còn, chỉ trống ô quản lý.
  manager_id  uuid references public.profiles (id) on delete set null,
  note        text,
  active      boolean not null default true,
  position    integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.studio_branches enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/inbox_unified.sql — Hộp thư hợp nhất: gom tin Zalo/Facebook/Instagram/website về một chỗ
-- ══════════════════════════════════════════════════════════════════════════

-- ── 1. KÊNH ĐÃ NỐI ─────────────────────────────────────────────────────────
-- `external_id` là định danh của kênh trên nền tảng đó: page_id của Facebook,
-- ig business id của Instagram, oa_id của Zalo OA, uid của tài khoản Zalo cá
-- nhân. Với chatbox website thì dùng chính owner_id (mỗi studio một widget).
--
-- `unique (platform, external_id)` là CỐ Ý ở phạm vi toàn hệ thống, không phải
-- theo từng studio: webhook Facebook chỉ đưa page_id, ta phải tra ngược ra chủ
-- studio từ đó. Một page thuộc về đúng một studio — studio thứ hai nối cùng
-- page sẽ bị chặn ngay ở đây thay vì âm thầm cướp tin của nhau.
create table if not exists public.inbox_channels (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  platform      text not null
                  check (platform in ('website', 'zalo_oa', 'zalo_personal', 'facebook', 'instagram', 'tiktok')),
  external_id   text not null default 'default',
  name          text,                         -- tên hiển thị (tên page/OA) cho UI
  status        text not null default 'connected'
                  check (status in ('connected', 'disconnected', 'error')),

  -- Bí mật của kênh — AES-256-GCM (src/lib/zalo/crypto.ts), KHÔNG bao giờ lưu thô.
  -- Facebook/Instagram: { pageAccessToken }. Zalo OA/cá nhân đọc lại từ
  -- studio_zalo nên để null.
  secret        text,

  -- Chế độ AI của kênh: 'auto' = bot tự trả lời, 'off' = chỉ người trả lời.
  -- Từng hội thoại còn công tắc riêng (inbox_conversations.ai_enabled) đè lên đây.
  ai_mode       text not null default 'auto' check (ai_mode in ('auto', 'off')),

  last_error    text,
  connected_at  timestamptz default now(),
  updated_at    timestamptz not null default now(),
  unique (platform, external_id)
);

alter table public.inbox_channels enable row level security;

-- ── 2. NGƯỜI NHẮN ──────────────────────────────────────────────────────────
create table if not exists public.inbox_contacts (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles (id) on delete cascade,
  channel_id       uuid not null references public.inbox_channels (id) on delete cascade,
  -- Id của người này trên nền tảng đó (psid Facebook, uid Zalo, sessionId website).
  external_user_id text not null,
  name             text,
  avatar_url       text,
  phone            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (channel_id, external_user_id)
);

alter table public.inbox_contacts enable row level security;

-- ── 3. HỘI THOẠI ───────────────────────────────────────────────────────────
-- Một người trên một kênh = một hội thoại chạy dài (không cắt theo phiên), để
-- lần sau khách nhắn lại thì nhân viên còn thấy nguyên lịch sử đã tư vấn.
create table if not exists public.inbox_conversations (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles (id) on delete cascade,
  channel_id     uuid not null references public.inbox_channels (id) on delete cascade,
  contact_id     uuid not null references public.inbox_contacts (id) on delete cascade,

  status         text not null default 'open' check (status in ('open', 'closed')),
  -- Công tắc AI của RIÊNG hội thoại này. Nhân viên bấm "Tôi tiếp quản" → false,
  -- AI ngừng trả lời cho tới khi bật lại. Đây là lời hứa quan trọng nhất của
  -- màn hình: đã có người vào thì bot không được chen ngang.
  ai_enabled     boolean not null default true,
  -- Ai đang phụ trách (tài khoản nhân viên). null = chưa ai nhận.
  assignee_id    uuid references public.profiles (id) on delete set null,

  -- Bản xem trước cho danh sách bên trái — nhân đôi dữ liệu có chủ đích, để vẽ
  -- danh sách 300 hội thoại bằng MỘT truy vấn thay vì 300 lần lấy tin cuối.
  last_message      text,
  last_message_at   timestamptz not null default now(),
  last_direction    text check (last_direction in ('in', 'out')),
  -- Mốc tin CUỐI CÙNG của khách. Tách riêng khỏi last_message_at vì nó quyết
  -- định chuyện khác hẳn: Facebook cho nhắn lại trong 24 giờ, Zalo OA 48 giờ,
  -- tính từ tin của KHÁCH — chứ không phải từ tin studio vừa gửi. Nhân đôi ở
  -- đây để danh sách hội thoại biết ngay ô soạn tin còn mở hay đã khoá, khỏi
  -- phải quét bảng tin cho từng dòng.
  last_inbound_at   timestamptz,
  -- Số tin của khách chưa ai đọc. Nhân viên mở hội thoại → về 0.
  unread            int not null default 0,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (contact_id)
);

alter table public.inbox_conversations enable row level security;

-- ── 4. TIN NHẮN ────────────────────────────────────────────────────────────
-- `sender` phân biệt AI với người: khách phải biết mình đang nói với ai, và
-- studio phải xem lại được bot đã hứa gì với khách.
create table if not exists public.inbox_messages (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  conversation_id uuid not null references public.inbox_conversations (id) on delete cascade,
  direction       text not null check (direction in ('in', 'out')),
  sender          text not null check (sender in ('customer', 'ai', 'staff', 'system')),
  -- Nhân viên nào gửi (khi sender = 'staff').
  sender_id       uuid references public.profiles (id) on delete set null,
  sender_name     text,
  body            text not null default '',
  -- [{ type: 'image'|'file'|'sticker', url, name }, ...]
  attachments     jsonb not null default '[]'::jsonb,
  -- Id tin trên nền tảng gốc — chống ghi trùng khi webhook bắn lại.
  external_id     text,
  status          text not null default 'sent' check (status in ('sent', 'failed')),
  error           text,
  created_at      timestamptz not null default now()
);

alter table public.inbox_messages enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/automations.sql — Việc tự động theo trạng thái hợp đồng (chạy SAU album_selection_done)
-- ══════════════════════════════════════════════════════════════════════════

-- ── Cấu hình từng luật ──────────────────────────────────────────────────────
create table if not exists public.studio_automations (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,

  -- Khoá luật, thuộc TẬP ĐÓNG khai ở src/lib/automations.ts (AUTOMATION_RULES).
  -- KHÔNG đặt check constraint liệt kê tên luật ở đây: thêm luật thứ chín sẽ
  -- phải sửa cả DB, và một dòng cấu hình của luật đã bỏ thì code chỉ đơn giản
  -- không đọc tới. Tập đóng được chốt ở tầng code, nơi nó được dùng.
  rule       text not null,

  enabled    boolean not null default false,
  -- Số ngày cho luật có mốc ngày (trước buổi chụp N ngày, quá hạn N ngày).
  -- null = dùng mặc định của luật.
  offset_days integer,
  -- Ghi đè câu chữ. null/rỗng = dùng câu mặc định của luật.
  message    text,
  updated_at timestamptz not null default now(),

  -- Mỗi studio một dòng cho mỗi luật.
  unique (owner_id, rule)
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.studio_automations    enable row level security;

-- ── Sổ ĐÃ CHẠY (chống lặp) ──────────────────────────────────────────────────
create table if not exists public.studio_automation_log (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  rule        text not null,
  contract_id uuid references public.studio_contracts (id) on delete cascade,

  -- Khoá chống lặp do src/lib/automations.ts sinh ra: "<luật>:<hợp đồng>" hoặc
  -- "<luật>:<hợp đồng>:<ref>". `ref` là id ĐỢT THANH TOÁN — hợp đồng chia 4 đợt
  -- thì mỗi đợt quá hạn là một lần nhắc riêng, không bị gộp mất ba.
  --
  -- UNIQUE ở đây là hàng rào THẬT, không chỉ để tra nhanh: hai lượt cron chạy
  -- chồng nhau (Vercel gọi lại vì timeout) sẽ bị chính DB chặn ở lượt thứ hai,
  -- chứ không dựa vào việc code kiểm tra trước rồi ghi sau.
  dedupe_key  text not null unique,

  fired_at    timestamptz not null default now()
);

alter table public.studio_automation_log enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_timesheet.sql — Chấm công thợ & khoảng rảnh (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ── Dòng chấm công ──────────────────────────────────────────────────────────
create table if not exists public.crew_timesheet (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,

  -- Định danh thợ. `phone` là khoá thật (thợ không có tài khoản); `crew_id` chỉ
  -- là tiện tra tên/vai trò khi thợ CÓ trong sổ. Thợ rời sổ thì dòng chấm công
  -- cũ vẫn còn để đối soát — nên `on delete set null`, không cascade.
  phone       text not null,
  crew_id     uuid references public.studio_crew (id) on delete set null,
  name        text,

  contract_id     uuid references public.studio_contracts (id) on delete set null,
  appointment_id  uuid references public.studio_appointments (id) on delete set null,

  -- Ngày làm, tách khỏi started_at: buổi chụp tiệc bắt đầu 19:00 và xong 02:00
  -- hôm sau vẫn phải nằm trong kỳ của NGÀY CHỤP, không nhảy sang tháng sau.
  work_date   date not null default current_date,

  started_at  timestamptz,
  -- null = ĐANG LÀM (chưa bấm xong). Số giờ của dòng này là `null`, KHÔNG phải
  -- 0 — xem `sessionHours`.
  ended_at    timestamptz,

  note        text,
  -- 'crew' = thợ tự bấm ở cổng thợ; 'studio' = studio nhập bù.
  source      text not null default 'crew' check (source in ('crew', 'studio')),
  created_at  timestamptz not null default now()
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.crew_timesheet  enable row level security;

-- ── Khoảng RẢNH thợ tự đăng ký ──────────────────────────────────────────────
-- Ngược của crew_unavailable. Cố ý là bảng RIÊNG chứ không thêm cột `kind` vào
-- crew_unavailable: bảng kia đã có RLS, index và một cổng ghi riêng, và "bận"
-- với "rảnh" có luật ưu tiên khác nhau (báo bận THẮNG khai rảnh — xem
-- `availabilityOn`). Trộn hai nghĩa vào một bảng là cách chắc chắn để một ngày
-- nào đó đọc sai chiều.
create table if not exists public.crew_available (
  id         uuid primary key default gen_random_uuid(),
  phone      text not null,
  date       date not null,
  start_time time,
  end_time   time,
  note       text,
  owner_id   uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (phone, date, start_time)
);

alter table public.crew_available  enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vendors.sql — Nhà cung cấp & đơn đặt ngoài
-- ══════════════════════════════════════════════════════════════════════════

-- ── Sổ nhà cung cấp ─────────────────────────────────────────────────────────
create table if not exists public.studio_vendors (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  name       text not null default '',
  kind       text not null default 'other'
               check (kind in ('album', 'makeup', 'dress', 'car', 'venue', 'print', 'other')),
  phone      text,
  contact    text,
  note       text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Xoá đơn thì dòng chi đi theo (on delete cascade ở trên) — tiền của một đơn
-- không còn tồn tại thì cũng không được nằm lại trong báo cáo.

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.studio_vendors enable row level security;

-- ── Đơn đặt ngoài ───────────────────────────────────────────────────────────
create table if not exists public.vendor_orders (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,

  -- Nhà cung cấp rời sổ thì đơn CŨ vẫn phải đọc được để đối soát → set null,
  -- không cascade. `vendor_name` giữ lại tên tại thời điểm đặt.
  vendor_id   uuid references public.studio_vendors (id) on delete set null,
  vendor_name text,

  -- Đơn có thể không gắn hợp đồng nào (mua phông nền, in card studio).
  contract_id uuid references public.studio_contracts (id) on delete set null,

  title       text not null default '',
  amount      integer not null default 0,  -- VND
  -- đã gửi → đang làm → đã nhận → đã giao khách. KHÔNG có "đã huỷ": đơn huỷ thì
  -- xoá, vì một đơn huỷ còn nằm đây sẽ tiếp tục được cộng tiền và tiếp tục bị
  -- đếm là trễ hẹn (xem src/lib/vendors.ts).
  status      text not null default 'sent'
                check (status in ('sent', 'doing', 'received', 'delivered')),
  due_date    date,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.vendor_orders  enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/accounting.sql — Phiếu thu có số & khoá sổ kế toán
-- ══════════════════════════════════════════════════════════════════════════

-- ── Bộ đếm số phiếu theo studio × năm ───────────────────────────────────────
-- Cấp số bằng UPDATE ... RETURNING trên một dòng (xem hàm bên dưới) nên hai lần
-- bấm in cùng lúc KHÔNG thể nhận cùng một số.
create table if not exists public.studio_receipt_seq (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  year     integer not null,
  last_no  integer not null default 0,
  primary key (owner_id, year)
);

alter table public.studio_receipt_seq enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_people.sql — Gom ảnh theo từng người trong album (chạy SAU schema.sql — cần albums + photos)
-- ══════════════════════════════════════════════════════════════════════════

-- ── Người ───────────────────────────────────────────────────────────────────
create table if not exists public.album_people (
  id             uuid primary key default gen_random_uuid(),
  album_id       uuid not null references public.albums (id) on delete cascade,
  -- Tên studio đặt. Rỗng = chưa đặt tên → không hiện chip cho khách.
  name           text not null default '' check (char_length(name) <= 60),
  -- Số khuôn mặt gom được. Chỉ để studio xếp thứ tự và nhìn ra cụm rác.
  face_count     int  not null default 0,
  -- Ảnh đại diện + khuôn mặt thứ mấy trong ảnh đó (một tấm có nhiều người).
  cover_photo_id uuid references public.photos (id) on delete set null,
  cover_at       int  not null default 0,
  /*
   * Tâm cụm: trung bình các vector 128 chiều của người này.
   *
   * Để làm gì: studio thật KHÔNG quét một lần rồi xong. Họ giao đợt đầu, chụp
   * thêm, rồi quét đợt hai. Không có vector lưu lại thì lần quét sau ra một bộ
   * người HOÀN TOÀN MỚI, studio phải đặt tên lại từ đầu và chip của khách đứt.
   * Có nó thì cụm mới ghép được vào người cũ (src/lib/face-people.ts).
   *
   * real[] chứ không phải jsonb: 128 số float4 = ~540 byte, jsonb numeric gấp
   * gần ba. Sai số float4 (~7 chữ số) không đáng kể so với ngưỡng 0,6.
   *
   * Ràng buộc độ dài là hàng rào thật: một vector sai chiều vẫn ghi được nhưng
   * làm mọi phép ghép sai lặng lẽ về sau.
   */
  descriptor     real[] check (descriptor is null or array_length(descriptor, 1) = 128),
  position       int  not null default 0,
  created_at     timestamptz not null default now()
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
-- Chủ album (và admin) đọc/ghi. KHÔNG mở đọc công khai: trang khách
-- (src/app/a/[slug]/page.tsx) chạy trên máy chủ bằng service role, nên khách
-- không cần quyền gì trên bảng này.
alter table public.album_people enable row level security;

-- ── Ảnh nào có ai ───────────────────────────────────────────────────────────
create table if not exists public.album_photo_people (
  -- album_id là bản sao CÓ CHỦ Ý của album_people.album_id: câu truy vấn duy
  -- nhất mà khách chạy là "lấy hết theo album", không cần join.
  album_id  uuid not null references public.albums (id) on delete cascade,
  person_id uuid not null references public.album_people (id) on delete cascade,
  photo_id  uuid not null references public.photos (id) on delete cascade,
  primary key (person_id, photo_id)
);

alter table public.album_photo_people enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_faces.sql — Kho khuôn mặt đã quét — để lượt quét tự động chạy tiếp được (chạy SAU album_people)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.album_faces (
  album_id   uuid not null references public.albums (id) on delete cascade,
  photo_id   uuid not null references public.photos (id) on delete cascade,
  -- Khuôn mặt thứ mấy TRONG tấm ảnh đó. Một tấm ảnh cưới có nhiều người.
  at         int  not null,
  /** Khung khuôn mặt [x, y, rộng, cao], chuẩn hoá 0…1 theo cạnh ảnh. */
  box        real[] not null check (array_length(box, 1) = 4),
  /** Vector đặc trưng 128 chiều, ĐỂ NGUYÊN như mô hình trả về. */
  descriptor real[] not null check (array_length(descriptor, 1) = 128),
  /** Điểm nét vùng mặt — để chọn ảnh đại diện cho mỗi người. */
  sharpness  real not null default 0,
  primary key (photo_id, at)
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
-- Chủ album (và admin) đọc/ghi. Khách KHÔNG cần quyền gì: trang khách chỉ đọc
-- album_people/album_photo_people, và đọc bằng service role trên máy chủ.
alter table public.album_faces enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/phien_ban_du_lieu_desktop.sql — Số phiên bản dữ liệu mỗi studio cho mstudo desktop: trả 304 không đọc bảng nào (chạy SAU contract_edit_requests, quote_items)
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- Số phiên bản dữ liệu của từng studio — cho mstudo desktop (chạy SAU schema.sql)
--
-- Desktop tải bản dữ liệu offline (/api/desktop/export?type=backup&lite=1) mỗi
-- 5 phút, kể cả khi thu xuống khay. Trước đây máy chủ đọc ĐỦ ~20 bảng rồi mới so
-- hash để trả 304 — 304 chỉ tiết kiệm băng thông Vercel, còn egress Supabase thì
-- vẫn tốn trọn mỗi lượt (288 lượt/ngày/máy).
--
-- Bảng này giữ MỘT con số cho mỗi studio, tự tăng bằng trigger mỗi khi một bảng
-- desktop dùng bị thêm / sửa / xoá. Máy chủ đọc con số (một dòng nhỏ) trước;
-- trùng với số máy đang giữ thì trả 304 mà không đọc bảng nào.
--
-- Chỉ service-role đọc (RLS bật, không policy) — route desktop dùng admin client.
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.studio_data_version (
  owner_id   uuid primary key references public.profiles (id) on delete cascade,
  version    bigint not null default 0,
  changed_at timestamptz not null default now()
);

alter table public.studio_data_version enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bank_auto_reconcile.sql — Tự xác nhận chuyển khoản qua SePay: mã đợt, khoá webhook, sổ giao dịch (chạy SAU referral_deposit)
-- ══════════════════════════════════════════════════════════════════════════

-- ── 2) Khoá webhook của từng studio ─────────────────────────────────────────
create table if not exists public.studio_bank_hooks (
  owner_id      uuid primary key references public.profiles (id) on delete cascade,
  provider      text not null default 'sepay' check (provider in ('sepay')),
  secret        text not null,
  enabled       boolean not null default true,
  last_event_at timestamptz,
  created_at    timestamptz not null default now()
);

alter table public.studio_bank_hooks enable row level security;

-- ── 3) Sổ giao dịch ngân hàng ──────────────────────────────────────────────
-- matched   — đã tự ghi vào đúng đợt / đúng cọc giữ ngày
-- unmatched — nội dung không có mã nào của studio, chờ studio gán tay
-- mismatch  — có mã nhưng không tự ghi được (đợt đã thu rồi, cọc chuyển thiếu…)
-- ignored   — studio bấm "Bỏ qua" (tiền riêng, không liên quan hợp đồng)
create table if not exists public.studio_bank_transactions (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  provider        text not null default 'sepay',
  provider_txn_id text not null,
  amount          bigint not null default 0,
  content         text,
  account_number  text,
  gateway         text,
  reference_code  text,
  txn_at          timestamptz,
  status          text not null default 'unmatched'
                    check (status in ('matched', 'unmatched', 'mismatch', 'ignored')),
  note            text,
  plan_id         uuid references public.contract_payment_plan (id) on delete set null,
  booking_id      uuid references public.studio_bookings (id) on delete set null,
  contract_id     uuid references public.studio_contracts (id) on delete set null,
  payment_id      uuid references public.contract_payments (id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (owner_id, provider, provider_txn_id)
);

alter table public.studio_bank_transactions enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_cancel_reschedule.sql — Huỷ hợp đồng (hoàn / giữ cọc, chính sách huỷ) + lịch sử dời lịch
-- ══════════════════════════════════════════════════════════════════════════

-- ── 4) Lịch sử dời lịch ─────────────────────────────────────────────────────
create table if not exists public.contract_reschedules (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  old_date    date,
  old_time    text,
  new_date    date not null,
  new_time    text,
  reason      text,
  fee         integer not null default 0,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table public.contract_reschedules enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_addenda.sql — Khoá giá sau khi khách ký + phụ lục hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.contract_addenda (
  id          uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.studio_contracts (id) on delete cascade,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  no          smallint not null default 1,
  title       text not null default '',
  note        text,
  -- Dòng nháp: [{ name, description, qty, unit_price }] — unit_price âm = giảm giá.
  lines       jsonb not null default '[]'::jsonb,
  signed_at   timestamptz,
  signed_by   text check (signed_by in ('client', 'studio')),
  signed_name text,
  signature   text,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (contract_id, no)
);

-- Đọc: mọi thành viên studio. Ghi: CHỈ qua route máy chủ (service role) — không
-- cấp policy ghi nào cho authenticated.
alter table public.contract_addenda enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_vouchers.sql — Voucher / thẻ quà tặng của studio (chạy SAU contract_cancel_reschedule)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.studio_vouchers (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null references public.profiles (id) on delete cascade,
  code                 text not null,
  title                text not null default 'Voucher chụp ảnh',
  amount               integer not null check (amount > 0),      -- mệnh giá (VND)
  price                integer not null default 0 check (price >= 0), -- giá bán thực thu
  buyer_name           text,
  buyer_phone          text,
  recipient_name       text,
  paid                 boolean not null default false,
  paid_method          text,
  paid_at              date,
  expires_on           date,
  status               text not null default 'active' check (status in ('active', 'redeemed', 'void')),
  redeemed_contract_id uuid references public.studio_contracts (id) on delete set null,
  redeemed_payment_id  uuid references public.contract_payments (id) on delete set null,
  redeemed_at          timestamptz,
  note                 text,
  created_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  unique (owner_id, code)
);

alter table public.studio_vouchers enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_voucher_program.sql — Chương trình voucher ưu đãi tự gắn mọi hợp đồng (chạy SAU studio_vouchers_loyalty)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.studio_voucher_program (
  owner_id      uuid primary key references public.profiles (id) on delete cascade,
  enabled       boolean not null default false,
  percent       smallint not null default 5 check (percent between 1 and 100),
  max_discount  integer check (max_discount is null or max_discount > 0),
  -- null = không giới hạn thời gian
  valid_months  smallint check (valid_months is null or valid_months between 1 and 120),
  title         text not null default 'Voucher ưu đãi lần sau',
  updated_at    timestamptz not null default now()
);

alter table public.studio_voucher_program enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_saved_signature.sql — Lưu chữ ký Bên A của studio để ký hợp đồng một chạm
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHỮ KÝ BÊN A ĐÃ LƯU CỦA STUDIO
--
-- Studio ký xác nhận hợp đồng rất nhiều lần — mỗi lần vẽ lại chữ ký trên màn
-- hình vừa mất công vừa mỗi lần một khác. Lưu MỘT chữ ký (tên người đại diện +
-- ảnh chữ ký) cho cả studio; lần sau bấm "Ký bằng chữ ký đã lưu" là xong.
--
-- Chỉ ghi qua route /api/studio/signature (chủ / quản lý), để một tài khoản
-- nhân viên bất kỳ không thay được chữ ký đại diện của studio. Thành viên
-- studio đọc được (màn hợp đồng cần hiện ra để ký).
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

create table if not exists public.studio_saved_signature (
  owner_id    uuid primary key references public.profiles (id) on delete cascade,
  signer_name text not null,
  signature   text not null,              -- ảnh PNG data URL
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);

alter table public.studio_saved_signature enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_audit_log.sql — Nhật ký thao tác tiền & hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- NHẬT KÝ THAO TÁC — tiền & hợp đồng
--
-- Studio có nhiều vai trò cùng ghi thu, sửa giá, đổi trạng thái. Một khoản thu
-- biến mất hay một giá bị sửa thì trước đây không ai biết là ai, lúc nào.
--
-- HAI ĐƯỜNG GHI, vì app ghi dữ liệu bằng hai cách:
--
--  1) Trigger dưới DB — cho mọi thao tác NGƯỜI DÙNG ghi thẳng từ trình duyệt
--     (ContractEditor ghi contract_payments / contract_items / studio_contracts
--     bằng supabase client). Người thao tác = auth.uid().
--  2) logAction() trong src/lib/audit-log.ts — cho các route MÁY CHỦ chạy bằng
--     service role (huỷ, dời lịch, đổi trạng thái, phụ lục, voucher…). Ở đó
--     auth.uid() là null nên trigger TỰ BỎ QUA, và route ghi kèm người thao tác
--     thật mà nó đã xác minh. Không ghi trùng, không mất người.
--
-- Bất biến: không có policy insert/update/delete cho authenticated — người dùng
-- chỉ ĐỌC được, không ai sửa hay xoá được dấu vết của chính mình.
-- Đọc: chủ studio, kế toán của studio, admin nền tảng.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

create table if not exists public.studio_audit_log (
  id          bigint generated always as identity primary key,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  actor_id    uuid references public.profiles (id) on delete set null,
  action      text not null,          -- 'payment.insert', 'contract.status', 'addendum.confirm'…
  entity      text not null,          -- 'payment' | 'expense' | 'contract' | 'voucher' | 'account'
  entity_id   uuid,
  -- Không khoá ngoại: nhật ký phải sống lâu hơn hợp đồng đã xoá.
  contract_id uuid,
  summary     text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);

alter table public.studio_audit_log enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vai_tro_tho_tu_dat.sql — Vai trò thợ studio tự đặt (đổi tên / ẩn / thêm vai trò) + bỏ ràng buộc vai trò contract_crew (chạy SAU crew_role_makeup)
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.studio_crew_roles (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  key        text not null check (length(key) between 1 and 40),
  -- Rỗng trên dòng đè vai trò có sẵn = giữ tên mặc định của app.
  label      text not null default '' check (length(label) <= 60),
  kinds      text[] not null default '{shoot,makeup,combo}'
               check (kinds <@ array['shoot', 'makeup', 'combo']::text[]),
  active     boolean not null default true,
  position   integer not null default 0,
  created_at timestamptz not null default now(),
  unique (owner_id, key)
);

alter table public.studio_crew_roles enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dem_anh_album_san.sql — Thư viện album: số ảnh từng album đếm sẵn bằng trigger, album_library_stats đọc số đó (chạy SAU tang_toc_thu_vien_album)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- SỐ ẢNH CỦA TỪNG ALBUM ĐẾM SẴN (thư viện album /dashboard/albums)
--
-- Vì sao: album_library_stats (tang_toc_thu_vien_album.sql) đếm lại TOÀN BỘ
-- bảng photos của studio mỗi lần mở thư viện. Đo thật trên production: 83 album
-- · ~143.000 ảnh → 83 lượt count(*) × ~19ms = ~1,6s, chiếm gần hết thời gian
-- dựng trang (EXPLAIN ANALYZE: Execution Time 1762ms, SubPlan đếm photos 1,6s).
-- Càng thêm ảnh càng chậm.
--
-- Cách làm: bảng album_photo_counts giữ sẵn số ảnh của từng album, trigger
-- CẤP CÂU LỆNH trên photos cộng/trừ theo transition table — một lượt đồng bộ
-- Drive chèn 2.000 ảnh chỉ cập nhật MỘT dòng đếm cho mỗi album, không phải
-- 2.000 lần. Số đếm KHÔNG ghi vào albums: albums có trigger updated_at, mà thư
-- viện sắp theo updated_at → album sẽ nhảy thứ tự mỗi lần thêm ảnh.
--
-- album_library_stats giữ NGUYÊN chữ ký và quyền: app không cần đổi gì. Album
-- chưa có dòng đếm thì hàm lùi về count(*) như cũ, nên kết quả luôn đúng kể cả
-- khi bảng đếm trống.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại (mỗi lần chạy nạp
-- lại số đếm từ đầu).
--
-- Lệch số (ví dụ sau khi chép dữ liệu với trigger bị tắt — xem
-- clone-from-old-project.sql) thì chạy lại file này, hoặc riêng câu nạp ở mục 4.
-- ============================================================================

-- ── 1) Bảng đếm ─────────────────────────────────────────────────────────────
create table if not exists public.album_photo_counts (
  album_id    uuid primary key references public.albums (id) on delete cascade,
  photo_count bigint not null default 0
);

-- Không policy nào: chỉ hàm SECURITY DEFINER bên dưới đọc/ghi bảng này.
alter table public.album_photo_counts enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ai_providers.sql — API key AI nhập trong trang quản trị: key chung của admin + key riêng của từng studio (đã mã hoá)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — API key AI nhập trong trang quản trị (thay cho biến CHAT_PROVIDERS).
--
-- Hai nơi lưu, bot thử theo thứ tự:
--   1. studio_ai_providers — key RIÊNG của từng studio (trang Chatbox). Studio
--      tự trả tiền AI; hỏng/hết hạn mức thì bot rơi xuống key chung.
--   2. admin_ai_providers  — key CHUNG do admin nhập (Quản trị hệ thống), dùng
--      cho mọi studio. Để trống thì code dùng CHAT_PROVIDERS trên Vercel như cũ.
--
-- Cột `providers` là danh sách nguồn ĐÃ MÃ HOÁ (AES-256-GCM, src/lib/zalo/crypto.ts)
-- — API key là tiền thật, lộ dump DB / backup cũng không đọc được. Cả hai bảng
-- REVOKE anon/authenticated, bật RLS không policy → chỉ service-role đọc/ghi;
-- mọi lượt đọc/ghi đi qua /api/admin/ai-providers và /api/studio/ai-providers.
--
-- Chạy trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
-- ============================================================================

create table if not exists public.admin_ai_providers (
  id         int primary key default 1 check (id = 1),
  providers  text,
  updated_at timestamptz not null default now()
);

alter table public.admin_ai_providers enable row level security;

create table if not exists public.studio_ai_providers (
  owner_id   uuid primary key references public.profiles (id) on delete cascade,
  providers  text,
  updated_at timestamptz not null default now()
);

alter table public.studio_ai_providers enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/anh_in_tang.sql — Ảnh in tặng: số ảnh in theo hợp đồng + khách chọn ảnh in trong album giao khách
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.print_picks (
  id          uuid primary key default gen_random_uuid(),
  album_id    uuid not null references public.albums (id) on delete cascade,
  photo_id    uuid not null references public.photos (id) on delete cascade,
  photo_name  text not null default '',
  created_at  timestamptz not null default now(),
  unique (album_id, photo_id)
);

-- RLS: chủ album (và admin) đọc; khách ghi qua service role trong API route
-- /api/album/[slug]/print — giống selections / dislikes.
alter table public.print_picks enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ke_hoach_cuoi.sql — Kế hoạch cưới của khách trên cổng khách: việc cần làm, ngân sách, lịch trình ngày cưới + bật/tắt theo hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.wedding_plans (
  id           uuid primary key default gen_random_uuid(),
  contract_id  uuid not null unique references public.studio_contracts (id) on delete cascade,
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  -- Ngày cưới — có thể KHÁC ngày chụp của hợp đồng (prewedding chụp trước vài tháng).
  wedding_date date,
  budget_total bigint not null default 0 check (budget_total >= 0),
  -- [{ id, title, when, done, note?, link? }]
  tasks        jsonb not null default '[]'::jsonb,
  -- [{ id, cat, name, estimate, paid, note? }]
  budget       jsonb not null default '[]'::jsonb,
  -- [{ id, time, title, place?, who? }]
  day_plan     jsonb not null default '[]'::jsonb,
  rev          integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.wedding_plans enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/binh_chon.sql — Bình chọn hệ thống: admin hỏi ý kiến mọi tài khoản, người dùng bỏ phiếu trong dashboard
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Bình chọn hệ thống — admin hỏi ý kiến mọi tài khoản (vd. "Chuyển giao diện
-- mới thành mặc định?"). Người dùng thấy một thẻ nổi trong dashboard, chọn một
-- hay nhiều phương án, bấm "Bình chọn" rồi xem kết quả.
--
-- Cả hai bảng chỉ đi qua API máy chủ (service-role): /api/polls (người dùng) và
-- /api/admin/polls (admin). Bật RLS mà KHÔNG mở policy nào — client trình duyệt
-- không đọc/ghi thẳng được, nên không ai sửa phiếu của người khác hay xem ai
-- chọn gì.
-- ============================================================================

create table if not exists public.system_polls (
  id         uuid primary key default gen_random_uuid(),
  question   text not null,
  -- Danh sách phương án, theo thứ tự hiển thị. Phiếu lưu CHỈ SỐ (0, 1, 2…).
  options    text[] not null,
  -- true = chọn được nhiều phương án.
  multi      boolean not null default false,
  -- everyone = mọi tài khoản đang hoạt động (kể cả nhân viên);
  -- owners   = chỉ chủ tài khoản.
  audience   text not null default 'everyone',
  -- Đang mở thì người dùng thấy thẻ bình chọn; đóng thì không ai bỏ phiếu nữa.
  active     boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at  timestamptz
);

alter table public.system_polls enable row level security;

-- Mỗi người MỘT phiếu cho mỗi bình chọn (bỏ phiếu lại = sửa phiếu cũ).
create table if not exists public.system_poll_votes (
  poll_id    uuid not null references public.system_polls (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  choices    smallint[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

alter table public.system_poll_votes enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ghep_layout.sql — Ghép layout ảnh đăng mạng xã hội trong album giao khách: bật/tắt theo hợp đồng và album lẻ + bộ layout khách giữ 1 ngày
-- ══════════════════════════════════════════════════════════════════════════

create table if not exists public.album_collages (
  id          uuid primary key default gen_random_uuid(),
  album_id    uuid not null references public.albums (id) on delete cascade,
  title       text not null default '' check (char_length(title) <= 80),
  -- { v, format, pages: [{ id, format?, background, frames: [...] }] } — xem
  -- src/lib/collage/types.ts. Trần ~200 KB để một lượt ghi lỗi không phình bảng.
  data        jsonb not null check (octet_length(data::text) <= 200000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Lưu lại là gia hạn: route máy chủ đặt lại = now() + 1 ngày mỗi lần ghi.
  expires_at  timestamptz not null default (now() + interval '1 day')
);

-- RLS: chủ album (và admin) đọc; khách đọc / ghi qua service role trong API
-- route /api/album/[slug]/collage — giống print_picks.
alter table public.album_collages enable row level security;

-- ── Thống kê ghép ảnh (studio xem ở tab Giao khách của album) ───────────────
create table if not exists public.album_collage_events (
  id          bigint generated always as identity primary key,
  album_id    uuid not null references public.albums (id) on delete cascade,
  -- set = khách tạo một bộ ghép mới; export = tải ảnh (n = số ảnh); video = tạo video.
  kind        text not null check (kind in ('set', 'export', 'video')),
  n           int  not null default 1 check (n between 0 and 1000),
  -- Mẫu đã dùng (họ bố cục, phong cách, mẫu chữ…) — vài trăm byte.
  meta        jsonb not null default '{}'::jsonb check (octet_length(meta::text) <= 4000),
  created_at  timestamptz not null default now()
);

alter table public.album_collage_events enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/gioi_han_tan_suat.sql — Giới hạn tần suất bền không cần Upstash: bộ đếm chống dò mật khẩu album / SĐT trong Postgres
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Giới hạn tần suất BỀN mà không cần Upstash — bộ đếm cửa sổ cố định nằm ngay
-- trong Postgres của Supabase.
--
-- Vì sao: các cửa dò "mật khẩu" ít chữ số (mật khẩu album, SĐT mở hợp đồng,
-- SĐT cô dâu / chú rể chọn ảnh in, ghép ảnh) cần một bộ đếm CHUNG cho mọi máy
-- chủ. Chưa cấu hình Upstash thì trước đây mỗi máy chủ serverless đếm riêng
-- trong bộ nhớ — kẻ dò chỉ cần gửi dồn để các lượt rơi vào nhiều máy chủ là
-- vượt giới hạn. Hàm dưới đây cho src/lib/rate-limit.ts một bộ đếm chung khi
-- thiếu Upstash (chỉ dùng cho các cửa nhạy cảm, nên rất ít lượt gọi).
--
-- Khoá là băm SHA-256 của "bucket:ip" (app băm trước khi gửi) — bảng không
-- chứa IP hay token thô. Chỉ service-role gọi được hàm; bật RLS, không policy.
-- Dòng cũ hơn 1 ngày tự được dọn dần ở ~2% lượt gọi, không cần cron.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

create table if not exists public.rate_limit_hits (
  key          text primary key,
  window_start timestamptz not null default now(),
  hits         int not null default 0
);

alter table public.rate_limit_hits enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/he_thong_van_hanh.sql — Sức khoẻ hệ thống: nhật ký lượt chạy cron / SQL lúc deploy, lỗi máy chủ gộp theo ngày, dung lượng database & storage (chỉ service-role)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Sức khoẻ hệ thống — nhật ký VẬN HÀNH để admin có một chỗ trả lời câu "đêm
-- qua mọi thứ có chạy không, cái gì đang hỏng".
--
-- Vì sao: các việc tự động chạy đêm (vercel.json → /api/cron/*) hỏng trong im
-- lặng, lỗi máy chủ chỉ nằm ở log Vercel không ai đọc, và gói Supabase Free có
-- trần cứng (database 500 MB, file 1 GB) đã từng khoá project một lần.
--
-- Mô hình:
--   • system_runs   — MỖI LƯỢT CHẠY một dòng. kind = 'cron' (src/lib/
--     system-runs.ts ghi sau mỗi lượt cron), 'sql' (scripts/chay-sql.mjs ghi
--     lúc deploy, detail = {sha256, git_sha, error?}), 'deploy', và 'alert'
--     (dấu "đã nhắc admin về việc quá hạn" — để mỗi ngày chỉ nhắc một lần).
--   • system_errors — lỗi GỘP: một dòng cho mỗi (chữ ký lỗi, ngày) kèm bộ đếm.
--     Chữ ký = băm của tên lỗi + dòng đầu thông báo (đã bỏ số / uuid) + đường
--     dẫn route, nên một lỗi lặp nghìn lần vẫn là một dòng. KHÔNG lưu thân
--     request, cookie, token hay query string.
--   • log_system_error()  — cộng dồn trong MỘT câu, báo lại lỗi này có MỚI
--     không (chưa gặp trong 7 ngày qua) để app chỉ nhắc admin lần đầu.
--   • system_run_state()  — lượt gần nhất + lượt TỐT gần nhất của từng việc.
--   • system_stats()      — dung lượng database, các bảng lớn nhất, từng bucket.
--   • prune_system_logs() — giữ bảng nhỏ: lượt chạy 60 ngày, lỗi 30 ngày.
--
-- Chỉ máy chủ (service-role) đụng tới: bật RLS, KHÔNG policy, thu hết quyền
-- của anon / authenticated. Không FORCE RLS — scripts/chay-sql.mjs ghi bằng
-- tài khoản chủ bảng (postgres).
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

create table if not exists public.system_runs (
  id          bigint generated by default as identity primary key,
  kind        text not null,              -- 'cron' | 'sql' | 'deploy'
  name        text not null,              -- 'reminders', 'zalo:money', 'backup', 'cap-nhat.sql'…
  ok          boolean not null,
  detail      jsonb,                      -- tóm tắt kết quả / câu lỗi (nhỏ, ≤ ~2 KB)
  duration_ms integer,
  started_at  timestamptz not null default now()
);

alter table public.system_runs enable row level security;

create table if not exists public.system_errors (
  signature  text not null,               -- băm do app tính (≤ 64 ký tự)
  day        date not null default ((now() at time zone 'utc')::date),
  source     text not null,               -- 'server' | 'client'
  message    text not null,               -- đã cắt ngắn
  path       text,                        -- route / đường dẫn, KHÔNG kèm query string
  sample     jsonb,                       -- mẫu nhỏ: dòng đầu stack, method, digest
  count      integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (signature, day)
);

alter table public.system_errors enable row level security;

-- ── Lỗi đã xử lý ─────────────────────────────────────────────────────────────
-- Admin bấm "Đã xử lý" trên trang Sức khoẻ → lỗi ẩn khỏi danh sách và không
-- còn tính vào "việc cần xem". Một chữ ký một dòng; lỗi đó XẢY RA LẠI sau mốc
-- này (system_errors.last_seen > resolved_at) thì tự hiện lại. Chỉ service-role.
create table if not exists public.system_error_resolved (
  signature   text primary key,
  resolved_at timestamptz not null default now()
);

alter table public.system_error_resolved enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/luu_luong.sql — Lưu lượng theo ngày: ước tính egress Supabase do app tự đếm + số liệu Vercel (workflow Đo lưu lượng), chỉ service-role
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LƯU LƯỢNG THEO NGÀY — để trang "Sức khoẻ hệ thống" cảnh báo TRƯỚC khi chạm
-- hạn mức gói Free (dự án từng bị Supabase khoá vì vượt 5 GB egress/tháng).
--
--   source = 'supabase-may-chu'    byte app (máy chủ) đọc từ Supabase — tự đếm
--   source = 'supabase-trinh-duyet' byte trình duyệt đọc thẳng từ Supabase — tự đếm
--   source = 'vercel'              số liệu Vercel (API chi phí FOCUS), workflow
--                                  GitHub "Đo lưu lượng" ghi mỗi ngày
--
-- Supabase KHÔNG có API công khai trả số egress, nên hai dòng supabase-* là
-- ƯỚC TÍNH do chính app đếm (không gồm ảnh / file tải thẳng từ Storage).
-- Chỉ service-role đọc ghi (RLS bật, không policy). Chạy lại an toàn.
-- ============================================================================

create table if not exists public.system_usage (
  day        date not null,
  source     text not null,
  metric     text not null,
  quantity   double precision not null default 0,
  unit       text,
  cost       double precision,
  requests   bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, source, metric)
);

alter table public.system_usage enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/chup_theo_khung_gio.sql — Chụp theo khung giờ (mini-session): đợt chụp, khoá khung UNIQUE, giữ chỗ chờ cọc, tự sinh lịch làm việc (chạy SAU referral_deposit và studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHỤP THEO KHUNG GIỜ (mini-session) — docs/goi-y-tinh-nang-vong-2.md §5
--
-- Ngày Tết / Trung thu studio chụp 20–30 khách, mỗi người 15–20 phút. Form đặt
-- lịch chỉ hỏi MỘT ngày nên studio phải nhắn qua lại để xếp giờ. Ở đây studio
-- mở một "đợt chụp", khách tự chọn khung còn trống rồi cọc.
--
-- MÔ HÌNH
--   studio_mini_sessions  một đợt chụp = ngày + giờ bắt đầu/kết thúc + độ dài
--                         khung + nghỉ giữa khung + giá + cọc + link công khai.
--                         Khung giờ SUY RA từ các số đó, không lưu dòng trống.
--   studio_mini_slots     MỘT dòng cho mỗi khung ĐÃ CÓ NGƯỜI (khoá chỗ).
--                         UNIQUE (session_id, start_min) → hai khách không thể
--                         cùng giữ một khung, kể cả khi bấm cùng một mili-giây.
--   studio_bookings       khách đặt online vẫn là một yêu cầu đặt lịch thường
--                         (+ slot_session_id, slot_start_min) → dùng lại nguyên
--                         bước cọc VietQR, ảnh biên lai, SePay tự xác nhận, và
--                         hiện trong màn "Đặt lịch khách". Studio đặt tay cho
--                         khách vãng lai thì chỉ có dòng khoá, không có yêu cầu.
--
-- GIỜ lưu bằng SỐ PHÚT từ 00:00 (start_min) chứ không phải 'HH:MM': kiểm "có
-- phải khung thật của đợt không" là một phép chia dư, không phải tách chuỗi.
--
-- GIỮ CHỖ CHỜ CỌC
--   Khung cần cọc được giữ tới hold_expires_at (máy chủ truyền số phút, hiện
--   30). Đồng hồ DỪNG (hold_expires_at = null → chắc chỗ) khi cọc của yêu cầu
--   chuyển sang 'paid' (khách báo đã chuyển / gửi biên lai) hoặc 'confirmed'
--   (studio hay SePay xác nhận). Quá hạn mà chưa dừng → mini_release_expired
--   xoá khoá, khung trống lại. Khách chuyển MUỘN: trigger thử lấy lại đúng
--   khung đó nếu còn trống, không thì báo studio qua chuông.
--
-- LỊCH LÀM VIỆC
--   Trigger trên studio_mini_slots là NƠI DUY NHẤT sinh / sửa / xoá dòng
--   studio_appointments (kind 'shoot') của khung — không route nào tự làm.
--
-- QUYỀN
--   Thành viên studio chỉ ĐỌC. Mọi lệnh ghi đi qua route máy chủ (service
--   role) hoặc hàm mini_book_slot — chỉ service_role gọi được. anon không có gì.
--
-- Chạy SAU referral_deposit.sql và studio_appointments.sql. Chạy lại vô hại.
-- ============================================================================

create table if not exists public.studio_mini_sessions (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  -- Mã trong link công khai /book/dot/<token>. Dài, ngẫu nhiên, không đoán được.
  token         text not null unique,
  title         text not null default '',
  session_date  date not null,
  start_min     integer not null check (start_min between 0 and 1439),
  end_min       integer not null check (end_min between 1 and 1439),
  slot_minutes  integer not null check (slot_minutes between 5 and 480),
  gap_minutes   integer not null default 0 check (gap_minutes between 0 and 240),
  price         integer not null default 0 check (price >= 0),
  -- Cọc mỗi khung (VND). 0 = không cần cọc → đặt là chắc chỗ ngay.
  deposit       integer not null default 0 check (deposit >= 0),
  location      text,
  note          text,
  -- false = khách không đặt online được nữa (studio vẫn đặt tay được).
  is_open       boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (end_min > start_min)
);

alter table public.studio_mini_sessions enable row level security;

create table if not exists public.studio_mini_slots (
  id              uuid primary key default gen_random_uuid(),
  session_id      uuid not null references public.studio_mini_sessions (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  start_min       integer not null check (start_min between 0 and 1439),
  -- Yêu cầu đặt lịch của khách online. Xoá yêu cầu → khung tự trống lại.
  booking_id      uuid references public.studio_bookings (id) on delete cascade,
  -- Dòng trên Lịch làm việc do trigger sinh. Nhân viên xoá dòng lịch thì khung
  -- VẪN giữ (set null): thà thiếu một dòng lịch còn hơn hai khách một khung.
  appointment_id  uuid references public.studio_appointments (id) on delete set null,
  customer_name   text not null default '',
  customer_phone  text not null default '',
  note            text,
  -- null = chắc chỗ. Có giá trị = đang giữ chờ cọc tới thời điểm đó.
  hold_expires_at timestamptz,
  source          text not null default 'online' check (source in ('online', 'manual')),
  created_at      timestamptz not null default now(),
  constraint studio_mini_slots_slot_uniq unique (session_id, start_min)
);

alter table public.studio_mini_slots enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/be_may_anh.sql — Bé Máy Ảnh: thú ảo trong dashboard — điểm danh & nhiệm vụ hằng ngày (chỉ cần profiles)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- BÉ MÁY ẢNH — thú ảo trong dashboard, để người dùng mstudo quay lại mỗi ngày.
--
-- Mỗi TÀI KHOẢN đăng nhập (chủ studio lẫn nhân viên) nuôi một bé riêng. Bé lớn
-- lên nhờ điểm danh hằng ngày và làm việc thật trong app (tạo album, tạo hợp
-- đồng, ghi khoản thu). Luật chơi nằm ở src/lib/pet.ts, API ở /api/pet.
--
-- Vì sao KHÔNG lưu cột xp / streak trên bảng bé: hai lượt bấm cùng lúc sẽ đọc
-- cùng một số cũ rồi ghi đè nhau. Ở đây mỗi lần nhận thưởng là MỘT DÒNG trong
-- pet_claims với khoá chính (user_id, day, task) — Postgres tự chặn nhận trùng,
-- còn tổng XP và chuỗi ngày được TÍNH LẠI từ các dòng đó. Không có gì để lệch.
--
-- Cả hai bảng chỉ đi qua API máy chủ (service-role). Bật RLS mà KHÔNG mở policy
-- nào: trình duyệt không tự cộng XP cho mình được.
--
-- Chạy 1 lần trong Supabase SQL Editor; an toàn khi chạy lại.
-- ============================================================================

create table if not exists public.pets (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  -- Tên người dùng đặt cho bé. Giới hạn độ dài ở tầng API (cleanName).
  name       text not null default 'Bé Chớp',
  -- Phụ kiện đang đeo — khoá thuộc tập đóng OUTFITS trong src/lib/pet.ts.
  -- null = không đeo gì. Không đặt check constraint: thêm phụ kiện mới không
  -- phải sửa DB, khoá lạ thì code bỏ qua.
  outfit     text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.pets       enable row level security;

create table if not exists public.pet_claims (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  -- Ngày theo giờ Việt Nam (todayVN) — sang ngày mới là nhận lại được.
  day        date not null,
  -- 'feed' (điểm danh) hoặc một nhiệm vụ trong TASKS của src/lib/pet.ts.
  task       text not null,
  -- XP đã cộng ở lần nhận này (gồm cả thưởng chuỗi ngày nếu có).
  xp         integer not null check (xp >= 0 and xp <= 500),
  created_at timestamptz not null default now(),
  primary key (user_id, day, task)
);

alter table public.pet_claims enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ma_so_khong_trung.sql — Mã hợp đồng / báo giá không trùng: bộ đếm nguyên tử theo studio + tháng (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Mã hợp đồng / báo giá KHÔNG TRÙNG (chạy SAU schema.sql)
--
-- Trước đây số thứ tự = đếm số mã đã có trong tháng + 1. Hai cách ra mã trùng:
--   • xoá một hợp đồng giữa chừng: có 001, 002, 003, xoá 002 → đếm được 2 →
--     mã kế là 003, trùng với cái đang có;
--   • hai người tạo cùng lúc: cùng đếm ra 2, cùng nhận 003.
-- Không có ràng buộc unique nên trùng là lọt im lặng.
--
-- Giờ: bộ đếm theo (studio, tiền tố tháng), lấy số bằng MỘT câu
-- `insert … on conflict do update … returning` — nguyên tử, hai lượt cùng lúc
-- nhận hai số khác nhau. Lần đầu (hoặc khi có mã nhập tay lớn hơn) bộ đếm tự
-- bắt kịp số LỚN NHẤT đang có, nên xoá hợp đồng không làm lùi số.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists public.studio_code_seq (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  prefix   text not null,
  last     integer not null default 0,
  primary key (owner_id, prefix)
);

-- Chỉ hàm security definer bên dưới đọc/ghi bảng này.
alter table public.studio_code_seq enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/yeu_cau_sua_anh.sql — Yêu cầu sửa ảnh: khách khoanh chỗ cần sửa, studio sửa, khách duyệt trước/sau
-- ══════════════════════════════════════════════════════════════════════════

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

-- RLS: chủ album (và admin) CHỈ ĐỌC. Mọi lượt ghi (khách lẫn studio) đi qua API
-- route bằng service role, nơi đã kiểm ảnh thuộc album, trạng thái, độ dài…
-- Cho ghi thẳng qua PostgREST thì chủ album gắn được photo_id của album người
-- khác vào yêu cầu của mình và đọc ngược tên / file Drive của ảnh đó.
alter table public.photo_edit_requests enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_may_studio.sql — Album từ máy studio (MStudo Desktop 1.4): máy chính + Cloudflare Tunnel, bản đồ ảnh trên máy, cài đặt đồng bộ Drive / định dạng tên thư mục (chạy SAU schema.sql, desktop_devices)
-- ══════════════════════════════════════════════════════════════════════════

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

alter table public.studio_local enable row level security;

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

alter table public.contract_local enable row level security;

-- Album đang dùng link máy studio.
create table if not exists public.album_local (
  album_id     uuid primary key references public.albums (id) on delete cascade,
  owner_id     uuid not null references public.profiles (id) on delete cascade,
  contract_id  uuid references public.studio_contracts (id) on delete set null,
  fallback     text not null default 'drive',
  published_at timestamptz not null default now()
);

alter table public.album_local enable row level security;

-- Ảnh của album ↔ đường dẫn tương đối trong thư mục hợp đồng trên máy studio.
create table if not exists public.album_local_photos (
  album_id      uuid not null references public.albums (id) on delete cascade,
  drive_file_id text not null,
  local_id      text not null,
  primary key (album_id, drive_file_id)
);

alter table public.album_local_photos enable row level security;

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

alter table public.local_thumb_folders enable row level security;

create table if not exists public.local_thumb_albums (
  folder_id text not null references public.local_thumb_folders (folder_id) on delete cascade,
  album_id  uuid not null references public.albums (id) on delete cascade,
  primary key (folder_id, album_id)
);

alter table public.local_thumb_albums enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_theo_su_kien.sql — Thêm album cho sự kiện khác trong cùng hợp đồng (đính hôn + đám cưới = hai album)
-- ══════════════════════════════════════════════════════════════════════════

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

-- RLS: chủ studio (và admin) CHỈ ĐỌC. Ghi đi qua API bằng service role, nơi đã
-- kiểm hợp đồng lẫn album đều của đúng studio đó — cho ghi thẳng qua PostgREST
-- thì gắn được album của studio khác vào hợp đồng của mình.
alter table public.contract_albums enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tha_tim_album_giao.sql — Khách thả tim ở album giao khách: lưu về studio, hiện ở tab Khách chọn
-- ══════════════════════════════════════════════════════════════════════════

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

-- RLS: chủ album (và admin) CHỈ ĐỌC; khách ghi qua service role trong
-- /api/album/[slug]/hearts.
alter table public.album_hearts enable row level security;


-- ══════════════════════════════════════════════════════════════════════════
-- PHẦN 2 — CỘT BỔ SUNG, CHỈ MỤC, HÀM, TRIGGER, DỮ LIỆU MẶC ĐỊNH
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- ▶ schema.sql — Nền: profiles, albums, hợp đồng, studio, site_settings, storage buckets
-- ══════════════════════════════════════════════════════════════════════════

-- For databases created before these existed:
alter table public.profiles add column if not exists monthly_album_limit integer default 5;

alter table public.profiles add column if not exists can_notes boolean not null default false;

alter table public.profiles alter column can_zip set default false;

create index if not exists albums_owner_idx on public.albums (owner_id);

create index if not exists album_sources_album_idx on public.album_sources (album_id);

create index if not exists photos_album_idx on public.photos (album_id);

create unique index if not exists photos_album_file_uidx
  on public.photos (album_id, drive_file_id);

create index if not exists selections_album_idx on public.selections (album_id);

create index if not exists selections_session_idx on public.selections (album_id, session_id);

-- For databases created before client notes existed:
alter table public.selections add column if not exists client_note text;

-- Enable Supabase Realtime on selections (live updates on the photographer's
-- dashboard). Idempotent — only adds the table if not already published.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'selections'
  ) then
    alter publication supabase_realtime add table public.selections;
  end if;
end $$;

create index if not exists dislikes_album_idx on public.dislikes (album_id);

create index if not exists dislikes_session_idx on public.dislikes (album_id, session_id);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'dislikes'
  ) then
    alter publication supabase_realtime add table public.dislikes;
  end if;
end $$;

create index if not exists album_shares_album_idx on public.album_shares (album_id);

-- ============================================================================
-- updated_at trigger for albums
-- ============================================================================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists albums_set_updated_at on public.albums;

create trigger albums_set_updated_at
  before update on public.albums
  for each row execute function public.set_updated_at();

-- ============================================================================
-- New auth user -> profile (default photographer, inactive until admin enables)
-- ============================================================================
-- Trigger này chạy TRONG cùng transaction với insert vào auth.users: nếu nó
-- lỗi thì tài khoản mới KHÔNG được lưu và Supabase trả về
-- "Database error saving new user" → màn hình đăng nhập báo server_error.
-- Vì vậy mọi lỗi tạo hồ sơ chỉ ghi cảnh báo, không chặn việc đăng ký/đăng nhập.
-- Xem thêm supabase/migrations/fix_google_signup_trigger.sql (kèm backfill).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    -- profiles.email là NOT NULL, còn auth.users.email có thể null.
    coalesce(new.email, new.raw_user_meta_data ->> 'email', new.id::text),
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      new.email,
      ''
    ),
    'photographer',
    true   -- self-serve: new sign-ups (incl. Google) can create albums right away
  )
  on conflict (id) do nothing;
  return new;
exception
  when others then
    raise warning 'handle_new_user failed for % : % (%)', new.id, sqlerrm, sqlstate;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- Helper: is the current user an admin?
-- ============================================================================
create or replace function public.is_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and is_active
  );
$$;

-- ============================================================================
-- Showcase / pinned flags for the public profile homepage
-- ============================================================================
alter table public.albums add column if not exists is_showcase boolean not null default false;

alter table public.albums add column if not exists is_pinned   boolean not null default false;

-- Drop the legacy fixed-brand watermark default; the app now falls back to the
-- studio's OWN name when watermark_text is null.
alter table public.albums alter column watermark_text drop default;

alter table public.albums add column if not exists kind        text;

-- e.g. "Phóng sự cưới"

-- ============================================================================
-- Delivery galleries (vieetjk.com/album) — reuse the albums/sources/photos
-- infrastructure with is_gallery = true. View password = the client's phone.
-- ============================================================================
alter table public.albums add column if not exists is_gallery     boolean not null default false;

alter table public.albums add column if not exists client_name    text;

alter table public.albums add column if not exists client_phone   text;

-- view password; never sent to the public client
alter table public.albums add column if not exists event_date     date;

-- wedding / engagement date
alter table public.albums add column if not exists category        text;

-- cuoi-hoi | su-kien | gia-dinh | video | khac
alter table public.albums add column if not exists category_label text;

-- custom label
alter table public.albums add column if not exists gallery_pinned  boolean not null default false;

-- pinned to homepage (no password)
create index if not exists albums_gallery_idx on public.albums (is_gallery, status);

-- Video support + per-account gallery permission + admin-curated featured photos
alter table public.photos add column if not exists is_video boolean not null default false;

alter table public.profiles add column if not exists can_galleries boolean not null default false;

alter table public.site_settings add column if not exists featured_images text[] not null default '{}';

alter table public.albums add column if not exists download_enabled boolean not null default true;

-- ============================================================================
-- Unified project model (gộp Album + Gallery): one album record can carry BOTH
-- a "selection" phase (original photos the client picks from) and a "delivery"
-- phase (finished photos to download). Each Drive source is tagged with its
-- stage; the album exposes one stage at a time to the client via `phase`.
-- Legacy records keep working unchanged: an old album = a project with only
-- selection sources, an old gallery = a project with only delivery sources.
-- ============================================================================
alter table public.album_sources add column if not exists stage text not null default 'selection'
  check (stage in ('selection', 'delivery'));

alter table public.albums add column if not exists phase text not null default 'selection'
  check (phase in ('selection', 'delivery'));

-- Watermark for the delivery phase (selection phase keeps using watermark_enabled).
alter table public.albums add column if not exists watermark_delivery boolean not null default false;

-- Backfill so existing rows behave exactly as before (idempotent):
--   galleries (is_gallery=true) -> phase 'delivery' and their sources -> 'delivery'
--   albums    (is_gallery=false) -> phase 'selection' (the column default)
update public.albums set phase = 'delivery' where is_gallery = true and phase <> 'delivery';

update public.album_sources s set stage = 'delivery'
  from public.albums a
  where s.album_id = a.id and a.is_gallery = true and s.stage <> 'delivery';

create index if not exists album_sources_stage_idx on public.album_sources (album_id, stage);

create index if not exists albums_phase_idx on public.albums (phase, status);

insert into public.site_settings (id) values (1) on conflict (id) do nothing;

-- Social links for databases created before these existed:
alter table public.site_settings add column if not exists contact_facebook text;

alter table public.site_settings add column if not exists contact_tiktok   text;

alter table public.site_settings add column if not exists contact_youtube  text;

-- Browser tab / SEO: custom <title>, meta description and favicon shown on the tab.
alter table public.site_settings add column if not exists site_title       text;

alter table public.site_settings add column if not exists site_description text;

alter table public.site_settings add column if not exists favicon_url      text;

-- Editable content of the upgrade page (headline, plan labels/features, the
-- feature-comparison table, coming-soon list). Falls back to code defaults when
-- empty. See src/lib/upgrade-content.ts.
alter table public.site_settings add column if not exists upgrade_content  jsonb;

-- Cờ bật/tắt tính năng toàn hệ thống (admin điều khiển). Ví dụ:
--   { "story": "coming_soon" }  → Love Story hiện nhãn "Sắp ra mắt" & tạm khoá.
alter table public.site_settings add column if not exists feature_flags jsonb not null default '{}'::jsonb;

-- Google Drive của ADMIN để lưu nội dung người dùng (logo, ảnh) thay cho dung
-- lượng Supabase. Kết nối 1 lần trong Cài đặt hệ thống → app lưu refresh_token
-- và id thư mục đã tạo. Xem src/lib/mstudo-drive.ts.
-- BẢO MẬT: refresh_token Drive admin ĐÃ CHUYỂN sang bảng riêng public.admin_drive
-- (chỉ service-role). site_settings có policy đọc công khai nên KHÔNG chứa bí mật.
-- (Migration admin_drive.sql copy giá trị cũ rồi drop 2 cột này.)
alter table public.site_settings drop column if exists drive_refresh_token;

alter table public.site_settings drop column if exists drive_folder_id;

-- One-time backfill from existing albums.
do $$
begin
  if not exists (select 1 from public.album_creations) then
    insert into public.album_creations (user_id, created_at)
    select owner_id, created_at from public.albums;
  end if;
end $$;

create or replace function public.enforce_album_quota()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim   integer;
  isadm boolean;
  cangal boolean;
  used  integer;
begin
  select monthly_album_limit, (role = 'admin'), can_galleries
    into lim, isadm, cangal
    from public.profiles where id = new.owner_id;

  if coalesce(new.is_gallery, false) then
    -- Only admins / permitted accounts may create delivery galleries.
    if not (coalesce(isadm, false) or coalesce(cangal, false)) then
      raise exception 'Tài khoản chưa được cấp quyền tạo gallery khách.'
        using errcode = 'P0001';
    end if;
    return new; -- galleries don't use the selection quota
  end if;
  if coalesce(isadm, false) then return new; end if;
  if lim is null then return new; end if;

  select count(*) into used
    from public.album_creations
    where user_id = new.owner_id
      and created_at >= date_trunc('month', now());

  if used >= lim then
    raise exception 'Đã đạt giới hạn % album trong tháng này.', lim
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists albums_quota on public.albums;

create trigger albums_quota
  before insert on public.albums
  for each row execute function public.enforce_album_quota();

-- Log each creation (append-only; survives album deletion).
create or replace function public.log_album_creation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_gallery, false) then return new; end if; -- galleries don't count
  insert into public.album_creations (user_id, created_at) values (new.owner_id, now());
  return new;
end;
$$;

drop trigger if exists albums_log_creation on public.albums;

create trigger albums_log_creation
  after insert on public.albums
  for each row execute function public.log_album_creation();

-- ============================================================================
-- Image-compress tool (img.vieetjk.com) — per-account usage limits.
--   compress_daily_limit  : "basic" compress (local files + public Drive link),
--                           counted PER DAY (Vietnam time). Free = 2/day.
--   compress_picker_limit : compress via the Google Picker (writes back to the
--                           user's own Drive), counted LIFETIME. Free = 1 (trial).
-- null = unlimited; admins are always exempt. Counted from an append-only log.
-- ============================================================================
alter table public.profiles add column if not exists compress_daily_limit integer default 2;

alter table public.profiles alter column compress_daily_limit set default 2;

-- Bump accounts still on the old default (1) to the new free allowance (2).
update public.profiles set compress_daily_limit = 2 where compress_daily_limit = 1;

alter table public.profiles add column if not exists compress_picker_limit integer default 1;

-- "Pro" watermark features (image/logo watermark + compressing in the watermark
-- tab): false for free accounts, admins always allowed.
alter table public.profiles add column if not exists can_watermark_pro boolean not null default false;

-- ============================================================================
-- Subscription plan (free | basic | studio). The plan drives the monthly
-- quotas in code; assigning a plan also syncs the legacy columns above.
-- ============================================================================
alter table public.profiles add column if not exists plan text not null default 'free';

-- Allow the Photographer tier (recreate the check constraint).
alter table public.profiles drop constraint if exists profiles_plan_check;

alter table public.profiles add constraint profiles_plan_check
  check (plan in ('free', 'basic', 'photographer', 'photographer_plus', 'studio'));

-- Billing cycle + auto-expiry. When the plan expires it is treated as 'free'.
alter table public.profiles add column if not exists plan_cycle text;

-- 'month' | 'year' | 'trial' | null
alter table public.profiles add column if not exists plan_expires_at timestamptz;

-- null = no expiry (free / lifetime)
-- Dùng thử: mỗi tài khoản chỉ được kích hoạt dùng thử MỘT lần (mọi gói / mọi mã).
alter table public.profiles add column if not exists trial_used_at timestamptz;

create index if not exists filter_usages_user_idx on public.filter_usages (user_id, created_at);

-- Admin-configurable plan prices (VND) + discounts shown on the pricing page.
alter table public.site_settings add column if not exists basic_discount_percent integer not null default 0;

alter table public.site_settings add column if not exists price_basic_month  integer not null default 50000;

alter table public.site_settings add column if not exists price_basic_year   integer not null default 500000;

alter table public.site_settings add column if not exists price_studio_month integer not null default 300000;

alter table public.site_settings add column if not exists price_studio_year  integer not null default 3000000;

alter table public.site_settings add column if not exists studio_promo_percent integer not null default 50;

alter table public.site_settings add column if not exists price_photographer_month integer not null default 100000;

alter table public.site_settings add column if not exists price_photographer_year  integer not null default 999000;

-- Gói Photographer Plus (báo giá + hợp đồng + tên miền riêng).
alter table public.site_settings add column if not exists price_photographer_plus_month integer not null default 129000;

alter table public.site_settings add column if not exists price_photographer_plus_year  integer not null default 1249000;

-- Per-plan general discount (%) applied to both billing cycles. (Cũ — giữ để tương thích.)
alter table public.site_settings add column if not exists basic_discount_percent             integer not null default 0;

alter table public.site_settings add column if not exists photographer_discount_percent      integer not null default 0;

alter table public.site_settings add column if not exists photographer_plus_discount_percent integer not null default 0;

alter table public.site_settings add column if not exists studio_discount_percent            integer not null default 0;

-- Giảm giá RIÊNG theo chu kỳ (tháng / năm) cho từng gói — dùng ở trang nâng cấp.
alter table public.site_settings add column if not exists basic_discount_month_percent             integer not null default 0;

alter table public.site_settings add column if not exists basic_discount_year_percent              integer not null default 0;

alter table public.site_settings add column if not exists photographer_discount_month_percent      integer not null default 0;

alter table public.site_settings add column if not exists photographer_discount_year_percent       integer not null default 0;

alter table public.site_settings add column if not exists photographer_plus_discount_month_percent integer not null default 0;

alter table public.site_settings add column if not exists photographer_plus_discount_year_percent  integer not null default 0;

alter table public.site_settings add column if not exists studio_discount_month_percent            integer not null default 0;

alter table public.site_settings add column if not exists studio_discount_year_percent             integer not null default 50;

-- Desired plan / billing cycle / discount code / contact phone on an upgrade request.
alter table public.upgrade_requests add column if not exists plan text;

alter table public.upgrade_requests add column if not exists cycle text;

alter table public.upgrade_requests add column if not exists discount_code text;

alter table public.upgrade_requests add column if not exists phone text;

alter table public.upgrade_requests add column if not exists amount integer;

alter table public.discount_codes add column if not exists max_uses integer;

alter table public.discount_codes add column if not exists used_count integer not null default 0;

alter table public.discount_codes add column if not exists expires_at timestamptz;

-- null = no expiry
alter table public.discount_codes add column if not exists cycle text;

-- null = any cycle, else 'month' | 'year'
alter table public.discount_codes add column if not exists trial_days integer;

alter table public.compress_usages add column if not exists kind text not null default 'basic';

create index if not exists compress_usages_user_idx
  on public.compress_usages (user_id, kind, created_at);

create index if not exists studio_contracts_owner_idx on public.studio_contracts (owner_id);

drop trigger if exists studio_contracts_set_updated_at on public.studio_contracts;

create trigger studio_contracts_set_updated_at
  before update on public.studio_contracts
  for each row execute function public.set_updated_at();

create index if not exists contract_items_contract_idx on public.contract_items (contract_id);

create index if not exists contract_crew_contract_idx on public.contract_crew (contract_id);

create index if not exists contract_crew_phone_idx on public.contract_crew (phone);

create index if not exists contract_edit_requests_contract_idx on public.contract_edit_requests (contract_id);

create index if not exists studio_crew_owner_idx on public.studio_crew (owner_id);

create index if not exists studio_events_owner_idx on public.studio_events (owner_id, event_date);

-- ── Studio: e-signature, payments, payroll, expenses ────────────────────────

-- Client e-signature on a contract (signed via the public /c/[token] portal).
alter table public.studio_contracts add column if not exists client_signed_name text;

alter table public.studio_contracts add column if not exists client_signature  text;

-- PNG data URL
alter table public.studio_contracts add column if not exists client_signed_at  timestamptz;

-- Crew payroll: mark a crew member's salary as paid.
alter table public.contract_crew add column if not exists paid    boolean not null default false;

alter table public.contract_crew add column if not exists paid_at timestamptz;

-- Unified client portal: link a contract to a delivery gallery + track when the
-- client first opened their portal link.
alter table public.studio_contracts add column if not exists gallery_album_id uuid references public.albums (id) on delete set null;

alter table public.studio_contracts add column if not exists client_viewed_at timestamptz;

-- Studio counter-signature (Bên A) shown on the contract PDF.
alter table public.studio_contracts add column if not exists studio_signed_name text;

alter table public.studio_contracts add column if not exists studio_signature  text;

-- PNG data URL
alter table public.studio_contracts add column if not exists studio_signed_at  timestamptz;

-- Photo-delivery deadline (for the late-delivery warning on the overview).
alter table public.studio_contracts add column if not exists delivery_due date;

-- Client's Facebook/Messenger link (so the studio can message them via Messenger).
-- The client can set this themselves from the portal, or the studio can enter it.
alter table public.studio_contracts add column if not exists client_messenger text;

-- Link a contract to a photo-selection album (/a/[slug]) so the client can pick
-- their photos straight from the unified portal.
alter table public.studio_contracts add column if not exists selection_album_id uuid references public.albums (id) on delete set null;

-- Per-contract calendar colour (hex) so multiple shoots on the same day are
-- easy to tell apart. Null = use the default gold marker.
alter table public.studio_contracts add column if not exists calendar_color text;

-- Monthly revenue target (mục tiêu doanh thu) per studio account.
alter table public.profiles add column if not exists monthly_revenue_target integer not null default 0;

-- Show the service's contract clauses on the public price list (studio toggle).
alter table public.profiles add column if not exists pl_show_clauses boolean not null default false;

alter table public.contract_products add column if not exists assigned_to uuid references public.profiles (id) on delete set null;

create index if not exists contract_products_contract_idx on public.contract_products (contract_id);

create index if not exists contract_quote_options_contract_idx on public.contract_quote_options (contract_id);

alter table public.studio_contracts add column if not exists chosen_quote_option_id uuid;

alter table public.studio_contracts add column if not exists chosen_quote_at timestamptz;

-- Pre-shoot brief (khách điền concept/yêu cầu qua cổng).
alter table public.studio_contracts add column if not exists brief_concept text;

alter table public.studio_contracts add column if not exists brief_outfit text;

alter table public.studio_contracts add column if not exists brief_refs text;

alter table public.studio_contracts add column if not exists brief_note text;

alter table public.studio_contracts add column if not exists brief_submitted_at timestamptz;

-- Lead source (nguồn khách) for the CRM + per-contract direct expenses.
alter table public.studio_contracts add column if not exists source text;

-- facebook | referral | google | walk_in | returning | other
-- Reuse studio_expenses for per-contract costs too (null contract_id = general).
alter table public.studio_expenses add column if not exists contract_id uuid references public.studio_contracts (id) on delete set null;

create index if not exists studio_expenses_contract_idx on public.studio_expenses (contract_id);

-- Whether a per-contract expense is a client-facing surcharge (shown + billed on
-- the client portal) or an internal-only cost (profit/loss only). Defaults true
-- to preserve existing billing; uncheck to keep a cost private to the studio.
alter table public.studio_expenses add column if not exists client_visible boolean not null default true;

create index if not exists studio_packages_owner_idx on public.studio_packages (owner_id);

alter table public.studio_pricelist add column if not exists list_key text not null default 'cuoi';

alter table public.studio_pricelist add column if not exists show_on_home boolean not null default true;

create index if not exists studio_pricelist_owner_idx on public.studio_pricelist (owner_id, list_key, position);

create index if not exists message_templates_owner_idx on public.message_templates (owner_id);

-- Online booking: a public per-studio link where prospective clients request a
-- date. Each studio gets a booking_token; requests land in studio_bookings.
alter table public.profiles add column if not exists booking_token text unique;

-- Secret token for the read-only .ics calendar feed (Google Calendar subscribe).
alter table public.profiles add column if not exists calendar_token text unique;

-- Contact + bank info shown on the public price list / booking pages.
alter table public.profiles add column if not exists pl_phone        text;

alter table public.profiles add column if not exists pl_facebook     text;

alter table public.profiles add column if not exists pl_bank_holder  text;

alter table public.profiles add column if not exists pl_bank_account text;

alter table public.profiles add column if not exists pl_bank_name    text;

alter table public.profiles add column if not exists pl_bank_bin     text;

-- VietQR (NAPAS) bank code, for payment QR generation
-- Price-list poster appearance: custom background / text / accent colours + logo.
alter table public.profiles add column if not exists pl_bg           text;

alter table public.profiles add column if not exists pl_text         text;

alter table public.profiles add column if not exists pl_accent       text;

alter table public.profiles add column if not exists pl_logo_url     text;

-- Studio brand: logo + display name shown to customers (white-label). Falls back
-- to pl_logo_url / full_name when unset. See src/lib/studio-brand.ts.
alter table public.profiles add column if not exists studio_logo_url  text;

alter table public.profiles add column if not exists studio_brand_name text;

-- Built-in price lists (e.g. 'cuoi', 'dinh-hon') the studio has hidden/removed.
alter table public.profiles add column if not exists pl_hidden_lists text[] not null default '{}';

-- Per-user custom labels for price list tabs (built-in + custom), key → label.
alter table public.profiles add column if not exists pl_list_labels  jsonb not null default '{}';

alter table public.profiles add column if not exists auto_client_emails boolean not null default false;

-- opt-in: auto-email clients (shoot reminder, review request)

-- Widen the shoot_type check to the fuller service list (idempotent).
alter table public.studio_contracts drop constraint if exists studio_contracts_shoot_type_check;

alter table public.studio_contracts add constraint studio_contracts_shoot_type_check
  check (shoot_type in ('photo', 'video', 'both', 'psc', 'makeup', 'rental', 'prewedding', 'wedding', 'other'));

alter table public.contract_templates drop constraint if exists contract_templates_shoot_type_check;

alter table public.contract_templates add constraint contract_templates_shoot_type_check
  check (shoot_type in ('photo', 'video', 'both', 'psc', 'makeup', 'rental', 'prewedding', 'wedding', 'other'));

alter table public.studio_bookings add column if not exists package_name  text;

alter table public.studio_bookings add column if not exists package_price integer;

alter table public.studio_bookings add column if not exists facebook      text;

create index if not exists studio_bookings_owner_idx on public.studio_bookings (owner_id, status);

create index if not exists studio_equipment_owner_idx on public.studio_equipment (owner_id);

create index if not exists contract_equipment_contract_idx on public.contract_equipment (contract_id);

-- Link an installment to the actual payment recorded when it is marked collected.
alter table public.contract_payment_plan add column if not exists payment_id uuid references public.contract_payments (id) on delete set null;

create index if not exists contract_payment_plan_contract_idx on public.contract_payment_plan (contract_id);

create index if not exists studio_notifications_owner_idx on public.studio_notifications (owner_id, read, created_at);

-- Thông báo hệ thống quan trọng: hiện popup nổi bắt buộc xác nhận (do admin bật).
alter table public.studio_notifications add column if not exists important boolean not null default false;

-- Album liên quan (vd khách chọn ảnh xong) → bấm thông báo mở thẳng album đó.
alter table public.studio_notifications add column if not exists album_id uuid references public.albums (id) on delete cascade;

create index if not exists contract_tasks_contract_idx on public.contract_tasks (contract_id);

create index if not exists contract_templates_owner_idx on public.contract_templates (owner_id);

create index if not exists contract_template_items_tpl_idx on public.contract_template_items (template_id);

create index if not exists crew_unavailable_phone_idx on public.crew_unavailable (phone, date);

-- Lịch thợ: mở rộng crew_unavailable từ "ngày bận" thành "mốc lịch có giờ".
-- Xem supabase/migrations/crew_schedule.sql.
alter table public.crew_unavailable add column if not exists start_time time;

alter table public.crew_unavailable add column if not exists end_time   time;

alter table public.crew_unavailable add column if not exists overnight  boolean not null default false;

alter table public.crew_unavailable add column if not exists title      text;

alter table public.crew_unavailable add column if not exists owner_id   uuid references public.profiles (id) on delete set null;

alter table public.crew_unavailable drop constraint if exists crew_unavailable_phone_date_key;

-- Lọc theo owner_id là đường đi CHÍNH của mọi truy vấn từ trình duyệt.
create index if not exists crew_unavailable_owner_date_idx on public.crew_unavailable (owner_id, date);

create index if not exists contract_payments_contract_idx on public.contract_payments (contract_id);

-- Optional proof-of-transfer image (uploaded to the payment-proofs bucket).
alter table public.contract_payments add column if not exists proof_url text;

create index if not exists contract_client_proofs_contract_idx on public.contract_client_proofs (contract_id);

alter table public.contract_client_proofs add column if not exists plan_id uuid references public.contract_payment_plan(id) on delete set null;

create index if not exists studio_expenses_owner_idx on public.studio_expenses (owner_id, spent_at);

-- ============================================================================
-- STORAGE: payment-proofs bucket (transfer screenshots attached to payments)
-- Bucket PUBLIC: ảnh mở bằng URL công khai (không cần policy SELECT). Policy chỉ
-- cho user đăng nhập đọc/ghi/xoá TRONG thư mục của chính mình (`<uid>/…`, hoặc
-- `tmp/<uid>/…` của luồng ảnh lớn) — /api/upload ghi đúng dạng đó. Ảnh khách
-- gửi (`client/…`, `booking/…`) đi qua service-role. KHÔNG có SELECT công khai:
-- nó chỉ mở đường LIỆT KÊ ảnh chuyển khoản của mọi studio.
-- split_part(name,'/',1) = (storage.foldername(name))[1], không phụ thuộc hàm riêng.
-- ============================================================================
insert into storage.buckets (id, name, public)
values ('payment-proofs', 'payment-proofs', true)
on conflict (id) do nothing;

-- ============================================================================
-- MULTI-ACCOUNT / STAFF PERMISSIONS
-- A studio owner (studio plan) can create staff sub-accounts. Staff rows have
-- studio_owner_id = the owner's profile id + a studio_role. Staff act on the
-- OWNER's data, so RLS allows any member of the studio.
-- ============================================================================
alter table public.profiles add column if not exists studio_owner_id uuid references public.profiles (id) on delete cascade;

alter table public.profiles add column if not exists studio_role text;

-- manager | staff | accountant
alter table public.studio_contracts add column if not exists assigned_to uuid references public.profiles (id) on delete set null;

create index if not exists profiles_studio_owner_idx on public.profiles (studio_owner_id);

-- True if the current user is the owner, a member of that studio, or an admin.
create or replace function public.is_studio_member(target uuid)
returns boolean language sql security definer stable set search_path = public as $$
  -- Chỉ tài khoản ĐANG HOẠT ĐỘNG (và chủ studio của nó cũng vậy) — bản đầy đủ,
  -- kèm lý do, ở migrations/phan_quyen_vai_tro_hop_dong.sql. Giữ các bản khai lại
  -- giống hệt nhau: chạy lại một file cũ không được làm mất kiểm tra is_active.
  select
    exists (
      select 1 from public.profiles me
      where me.id = auth.uid()
        and me.is_active
        and (
          target = me.id
          or (me.studio_owner_id = target
              and exists (select 1 from public.profiles o where o.id = target and o.is_active))
        )
    )
    or public.is_admin();
$$;

create index if not exists studio_services_owner_idx on public.studio_services (owner_id);

-- Link a contract / quote to the chosen studio service (for its clauses & label).
alter table public.studio_contracts add column if not exists service_id uuid references public.studio_services (id) on delete set null;

alter table public.studio_quotes    add column if not exists service_id uuid references public.studio_services (id) on delete set null;

-- Contract-child tables: gated via the parent contract's owner.
do $$
declare t text;
begin
  foreach t in array array['contract_items','contract_crew','contract_edit_requests','contract_payments','contract_payment_plan','contract_tasks','contract_equipment','contract_products','contract_quote_options']
  loop
    execute format('drop policy if exists %1$s_owner_all on public.%1$s', t);
    execute format($f$create policy %1$s_owner_all on public.%1$s for all using (exists (select 1 from public.studio_contracts c where c.id = contract_id and public.is_studio_member(c.owner_id))) with check (exists (select 1 from public.studio_contracts c where c.id = contract_id and public.is_studio_member(c.owner_id)))$f$, t);
  end loop;
end $$;

create index if not exists sites_subdomain_idx on public.sites (subdomain);

create index if not exists sites_custom_domain_idx on public.sites (custom_domain);

-- Custom domain (studio.com) — only used as the customer host once DNS is
-- verified & the domain is added to the hosting project.
alter table public.sites add column if not exists custom_domain_verified boolean not null default false;

create index if not exists site_blocks_site_idx on public.site_blocks (site_id, position);

create index if not exists album_designs_owner_idx on public.album_designs (owner_id, updated_at desc);

create index if not exists studio_quotes_owner_idx on public.studio_quotes (owner_id);

drop trigger if exists studio_quotes_set_updated_at on public.studio_quotes;

create trigger studio_quotes_set_updated_at
  before update on public.studio_quotes
  for each row execute function public.set_updated_at();

create index if not exists quote_items_quote_idx on public.quote_items (quote_id);

create index if not exists quote_adjustments_quote_idx on public.quote_adjustments (quote_id, created_at);

-- Quote-specific additions: capture client identity at the accept step.
alter table public.studio_quotes add column if not exists client_facebook       text;

alter table public.studio_quotes add column if not exists auto_create_contract  boolean not null default false;

-- Contracts now also keep a Facebook link (auto-filled when spawned from a quote).
alter table public.studio_contracts add column if not exists client_facebook text;

-- Mark a quote_item as a discount/combo line: it is subtracted from the total
-- instead of added. The same row stays in quote_items so the studio can edit
-- the name (e.g. "Giảm combo cưới"), amount, and whether it is optional.
alter table public.quote_items add column if not exists is_discount boolean not null default false;

-- ============================================================================
-- Promote your first admin (replace the email), run AFTER signing up once:
--   update public.profiles set role = 'admin', is_active = true,
--     can_zip = true, can_notes = true, monthly_album_limit = null
--   where email = 'you@example.com';
-- ============================================================================

-- Package grouping for quote items: items with the same package_group string
-- form a selectable bundle. The client picks the whole bundle at once.
alter table public.quote_items add column if not exists package_group text null;

-- Automatic bulk-select discount: when the client picks >= bulk_discount_min_items
-- optional items, knock bulk_discount_amount off the total.
-- Set bulk_discount_min_items = 0 to disable (default).
alter table public.studio_quotes add column if not exists bulk_discount_amount    bigint not null default 0;

alter table public.studio_quotes add column if not exists bulk_discount_min_items int    not null default 0;

-- Package-tied discount: packages are mutually exclusive (the client picks one
-- package). If the client selects the studio's designated package
-- (discount_package_group), bulk_discount_amount is knocked off the total.
alter table public.studio_quotes add column if not exists discount_package_group text null;

-- Track which affiliate code referred each user (set on first sign-up/visit).
alter table public.profiles add column if not exists referred_by text;

-- affiliate code

-- Commission % per plan (stored in site_settings).
alter table public.site_settings add column if not exists affiliate_commission_basic             int not null default 10;

alter table public.site_settings add column if not exists affiliate_commission_photographer      int not null default 10;

alter table public.site_settings add column if not exists affiliate_commission_photographer_plus int not null default 10;

alter table public.site_settings add column if not exists affiliate_commission_studio            int not null default 10;

-- ============================================================================
-- Google Calendar integration
-- ============================================================================
-- Encrypted OAuth2 refresh token for each user who connects Google Calendar.
alter table public.profiles add column if not exists google_refresh_token text;

-- Which Google Calendar ID to sync to (default: 'primary').
alter table public.profiles add column if not exists google_calendar_id   text;

-- Store the Google Calendar event ID on each local event so we can update/delete it.
alter table public.studio_events    add column if not exists gcal_event_id text;

alter table public.studio_contracts add column if not exists gcal_event_id text;

-- Auto-cleanup of client transfer-proof images: stamp when a contract is marked
-- completed; a daily cron purges its payment-proof images ~1 month later and
-- records when it did so (and notifies the studio).
alter table public.studio_contracts add column if not exists completed_at      timestamptz;

alter table public.studio_contracts add column if not exists proofs_purged_at  timestamptz;

create index if not exists wedding_invitations_owner_idx on public.wedding_invitations (owner_id);

create index if not exists wedding_invitations_contract_idx on public.wedding_invitations (contract_id);

create index if not exists wedding_invitations_slug_idx on public.wedding_invitations (slug);

drop trigger if exists wedding_invitations_set_updated_at on public.wedding_invitations;

create trigger wedding_invitations_set_updated_at
  before update on public.wedding_invitations
  for each row execute function public.set_updated_at();

create index if not exists wedding_rsvps_invitation_idx on public.wedding_rsvps (invitation_id);

-- Chứa cả ảnh bìa/album LẪN nhạc nền (.mp3…). Trần 12MB, không giới hạn MIME
-- (allowed_mime_types = null) để không chặn nhầm audio. on conflict do update để
-- chạy lại migration sửa được bucket cũ nếu trước đây lỡ đặt chỉ cho ảnh.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wedding-photos', 'wedding-photos', true, 12582912, null)
on conflict (id) do update
  set public = true,
      file_size_limit = 12582912,
      allowed_mime_types = null;

-- STORAGE: logos bucket (studio brand logo + price-list poster logo).
-- Public read bằng URL; user đăng nhập chỉ đọc/ghi/xoá trong thư mục của mình
-- (`<uid>/…` của /api/upload, `tmp/<uid>/…` của luồng ảnh lớn).
insert into storage.buckets (id, name, public)
values ('logos', 'logos', true)
on conflict (id) do nothing;

create index if not exists story_pages_owner_idx on public.story_pages (owner_id);

create index if not exists story_pages_contract_idx on public.story_pages (contract_id);

create index if not exists story_pages_slug_idx on public.story_pages (slug);

drop trigger if exists story_pages_set_updated_at on public.story_pages;

create trigger story_pages_set_updated_at before update on public.story_pages
  for each row execute function public.set_updated_at();

create index if not exists story_wishes_story_idx on public.story_wishes (story_id);

-- Love Story: guest contributions written to the COUPLE's own Google Drive.
alter table public.story_pages add column if not exists drive_refresh_token text;

-- couple's Drive OAuth (drive.file)
alter table public.story_pages add column if not exists drive_upload_folder text;

create index if not exists story_uploads_story_idx on public.story_uploads (story_id, approved, created_at);

create index if not exists desktop_devices_owner_idx on public.desktop_devices (owner_id);

-- Kết nối Drive TOÀN QUYỀN (scope drive) cho công cụ Lọc ảnh: chép ảnh vào bất
-- kỳ link studio có quyền sửa, tự động không cần đăng nhập lại. Tách riêng khỏi
-- refresh_token (drive.file) của luồng đồng bộ hợp đồng.
alter table public.studio_drive add column if not exists filter_refresh_token text;

-- Mỗi hợp đồng: thư mục Drive đã tạo + sơ đồ cây (local ↔ Drive) + mốc đồng bộ.
-- drive_tree = [{ path, id, role: 'selection'|'delivery'|null, excluded }]
alter table public.studio_contracts add column if not exists drive_folder_id text;

alter table public.studio_contracts add column if not exists drive_tree      jsonb;

alter table public.studio_contracts add column if not exists drive_synced_at timestamptz;

-- Studio chọn khi TẠO hợp đồng: tạo thư mục ảnh / video (chọn riêng).
alter table public.studio_contracts add column if not exists drive_make_photo boolean not null default true;

alter table public.studio_contracts add column if not exists drive_make_video boolean not null default false;

insert into public.admin_drive (id) values (1) on conflict (id) do nothing;

create index if not exists zalo_messages_owner_idx on public.zalo_messages (owner_id, created_at desc);

create index if not exists zalo_messages_pending_idx on public.zalo_messages (status) where status = 'pending';

-- ─── Form điền thông tin trước buổi chụp (gửi kèm nhắc lịch Zalo) ───────────
-- Khách mở bằng link riêng không mật khẩu (intake_token). intake = jsonb dữ liệu
-- (PSC: 2 phần nhà gái/nhà trai + vị trí lat/lng + link Maps). Xem migration
-- supabase/migrations/contract_intake.sql.
alter table public.studio_contracts add column if not exists intake_token       text unique;

alter table public.studio_contracts add column if not exists intake              jsonb;

alter table public.studio_contracts add column if not exists intake_submitted_at timestamptz;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ push_subscriptions.sql — Web Push (thông báo đẩy)
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists push_subscriptions_owner_idx on push_subscriptions (owner_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ wedding_invitations.sql — Thiệp cưới online
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists wedding_invitations_owner_idx on public.wedding_invitations (owner_id);

create index if not exists wedding_invitations_contract_idx on public.wedding_invitations (contract_id);

create index if not exists wedding_invitations_slug_idx on public.wedding_invitations (slug);

drop trigger if exists wedding_invitations_set_updated_at on public.wedding_invitations;

create trigger wedding_invitations_set_updated_at
  before update on public.wedding_invitations
  for each row execute function public.set_updated_at();

create index if not exists wedding_rsvps_invitation_idx on public.wedding_rsvps (invitation_id);

-- ============================================================================
-- STORAGE: wedding-photos bucket (ảnh bìa + album thiệp). Public read; writes
-- go through the service-role API (token-gated), so no authenticated policy.
-- ============================================================================
-- Chứa cả ảnh bìa/album LẪN nhạc nền (.mp3…). Trần 12MB (nhạc tối đa 10MB) và
-- KHÔNG giới hạn MIME (allowed_mime_types = null) để không chặn nhầm audio.
-- on conflict do update: chạy lại migration sẽ SỬA bucket cũ nếu trước đây lỡ
-- bị đặt chỉ cho ảnh (nguyên nhân "tải mp3 không được").
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('wedding-photos', 'wedding-photos', true, 12582912, null)
on conflict (id) do update
  set public = true,
      file_size_limit = 12582912,
      allowed_mime_types = null;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ story_pages.sql — Trang Love Story
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists story_pages_owner_idx on public.story_pages (owner_id);

create index if not exists story_pages_contract_idx on public.story_pages (contract_id);

create index if not exists story_pages_slug_idx on public.story_pages (slug);

drop trigger if exists story_pages_set_updated_at on public.story_pages;

create trigger story_pages_set_updated_at
  before update on public.story_pages
  for each row execute function public.set_updated_at();

create index if not exists story_wishes_story_idx on public.story_wishes (story_id);

-- ============================================================================
-- CÁCH 1: khách gửi ảnh/video → lưu vào Google Drive CỦA CHÍNH CẶP ĐÔI.
-- Cặp đôi nối Drive (OAuth drive.file) ngay trong trình sửa; file khách tải lên
-- được ghi vào một thư mục app tự tạo trên Drive của họ. Chạy phần dưới nếu bạn
-- đã có bảng story_pages từ trước.
-- ============================================================================
alter table public.story_pages add column if not exists drive_refresh_token text;

-- couple's Drive OAuth refresh token
alter table public.story_pages add column if not exists drive_upload_folder text;

create index if not exists story_uploads_story_idx on public.story_uploads (story_id, approved, created_at);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/c1_profiles_column_grants.sql — Vá C1: chặn leo thang đặc quyền trên profiles
-- ══════════════════════════════════════════════════════════════════════════

-- ── Kiểm tra sau khi chạy: liệt kê các cột authenticated còn được UPDATE ──────
-- Kết quả PHẢI chỉ gồm các cột an toàn ở trên (KHÔNG có role, is_active, plan…).
--
-- select column_name
-- from information_schema.column_privileges
-- where table_schema = 'public'
--   and table_name = 'profiles'
--   and grantee = 'authenticated'
--   and privilege_type = 'UPDATE'
-- order by column_name;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/admin_drive.sql — Vá bảo mật: tách refresh_token Drive của admin
-- ══════════════════════════════════════════════════════════════════════════

insert into public.admin_drive (id) values (1) on conflict (id) do nothing;

-- Copy giá trị cũ từ site_settings (nếu còn) rồi XÓA 2 cột bí mật khỏi bảng công khai.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'site_settings' and column_name = 'drive_refresh_token'
  ) then
    update public.admin_drive a
      set refresh_token = s.drive_refresh_token, folder_id = s.drive_folder_id, updated_at = now()
      from public.site_settings s
      where a.id = 1 and s.id = 1;
    alter table public.site_settings drop column if exists drive_refresh_token;
    alter table public.site_settings drop column if exists drive_folder_id;
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/atomic_redemptions.sql — Chống race condition khi dùng mã giảm giá / bản dùng thử
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Atomic redemption / trial claiming
--
-- Vá race condition trong các luồng đọc-rồi-ghi (read-modify-write) ở API:
--   • discount/redeem: "kiểm tra used_count < max_uses rồi +1" — hai request
--     đồng thời cùng đọc used_count cũ → vượt max_uses và mất lượt đếm.
--   • trial/start & redeem: "một lần dùng thử / tài khoản" chốt bằng
--     trial_used_at — hai request song song cùng thấy null → cấp 2 lần.
--   • affiliate/code: sinh mã ngẫu nhiên rồi select-kiểm-tra-trùng rồi insert —
--     không atomic; và lỗi insert bị nuốt → trả về mã chưa hề được lưu.
--
-- Cách vá: khoá hàng (SELECT … FOR UPDATE) để tuần tự hoá theo tài khoản/mã và
-- gộp toàn bộ kiểm tra + cập nhật vào MỘT transaction trong function. Các cột
-- gói (plan/limits) được truyền vào từ tầng ứng dụng để cấu hình gói vẫn nằm ở
-- JS (lib/plans.ts), function chỉ lo phần atomic.
-- ─────────────────────────────────────────────────────────────────────────

-- Đổi mã giảm giá dạng "dùng thử tức thì" (trial_days > 0). Trả về chuỗi trạng
-- thái: 'ok' | 'invalid' | 'expired' | 'used_up' | 'already_used'.
create or replace function public.redeem_discount_trial(
  p_code           text,
  p_user_id        uuid,
  p_expires        timestamptz,
  p_plan           text,
  p_album_limit    integer,
  p_can_zip        boolean,
  p_can_notes      boolean,
  p_can_galleries  boolean,
  p_watermark_pro  boolean
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.discount_codes;
begin
  -- Tuần tự hoá mọi lượt claim của CÙNG tài khoản (chốt "1 trial/account") và
  -- của CÙNG mã (chốt max_uses).
  perform 1 from public.profiles where id = p_user_id for update;
  select * into v_row from public.discount_codes where code = p_code for update;

  if not found or not v_row.active or coalesce(v_row.trial_days, 0) <= 0 then
    return 'invalid';
  end if;
  if v_row.expires_at is not null and v_row.expires_at < now() then
    return 'expired';
  end if;
  if v_row.max_uses is not null and coalesce(v_row.used_count, 0) >= v_row.max_uses then
    return 'used_up';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id and trial_used_at is not null) then
    return 'already_used';
  end if;
  if exists (select 1 from public.discount_redemptions where code = p_code and user_id = p_user_id) then
    return 'already_used';
  end if;

  update public.profiles set
    plan               = p_plan,
    monthly_album_limit = p_album_limit,
    can_zip            = p_can_zip,
    can_notes          = p_can_notes,
    can_galleries      = p_can_galleries,
    can_watermark_pro  = p_watermark_pro,
    plan_cycle         = 'trial',
    plan_expires_at    = p_expires,
    trial_used_at      = now()
  where id = p_user_id;

  insert into public.discount_redemptions (code, user_id) values (p_code, p_user_id);
  update public.discount_codes set used_count = coalesce(used_count, 0) + 1 where code = p_code;
  return 'ok';
end;
$$;

-- Dùng thử miễn phí (không cần mã). Trả về 'ok' | 'already_used' | 'already_paid'.
create or replace function public.start_free_trial(
  p_user_id        uuid,
  p_expires        timestamptz,
  p_plan           text,
  p_album_limit    integer,
  p_can_zip        boolean,
  p_can_notes      boolean,
  p_can_galleries  boolean,
  p_watermark_pro  boolean
) returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.profiles where id = p_user_id for update;

  if exists (select 1 from public.profiles where id = p_user_id and trial_used_at is not null) then
    return 'already_used';
  end if;
  if exists (
    select 1 from public.profiles
    where id = p_user_id and plan <> 'free' and coalesce(plan_cycle, '') <> 'trial'
      and plan_expires_at is not null and plan_expires_at > now()
  ) then
    return 'already_paid';
  end if;

  update public.profiles set
    plan               = p_plan,
    monthly_album_limit = p_album_limit,
    can_zip            = p_can_zip,
    can_notes          = p_can_notes,
    can_galleries      = p_can_galleries,
    can_watermark_pro  = p_watermark_pro,
    plan_cycle         = 'trial',
    plan_expires_at    = p_expires,
    trial_used_at      = now()
  where id = p_user_id;

  insert into public.discount_redemptions (code, user_id)
  values ('TRIAL_' || upper(p_plan), p_user_id)
  on conflict (code, user_id) do nothing;
  return 'ok';
end;
$$;

-- Tăng used_count có điều kiện (dùng cho luồng nâng cấp trả phí có mã giảm giá).
-- Một câu UPDATE … WHERE … RETURNING là atomic: nếu vượt max_uses/ hết hạn/
-- tắt thì không có hàng nào được cập nhật → trả về false.
create or replace function public.consume_discount_code(p_code text)
returns boolean
language sql
security definer
set search_path = public
as $$
  with bumped as (
    update public.discount_codes
    set used_count = coalesce(used_count, 0) + 1
    where code = p_code
      and active
      and (max_uses is null or coalesce(used_count, 0) < max_uses)
      and (expires_at is null or expires_at > now())
    returning 1
  )
  select exists (select 1 from bumped);
$$;

-- Lấy hoặc tạo mã affiliate của một user, atomic. Trả về mã cuối cùng.
-- Chống cả hai race: hai request cùng user (unique khi tạo) và trùng mã ngẫu
-- nhiên giữa các user (retry khi vướng ràng buộc unique của code).
create or replace function public.get_or_create_affiliate_code(p_user_id uuid, p_prefix text)
returns table(code text, active boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code   text;
  v_active boolean;
  v_try    text;
  i        integer := 0;
begin
  -- Tuần tự hoá theo user để hai request đồng thời không tạo hai mã.
  perform 1 from public.profiles where id = p_user_id for update;

  select ac.code, ac.active into v_code, v_active
  from public.affiliate_codes ac where ac.user_id = p_user_id limit 1;
  if found then
    return query select v_code, v_active;
    return;
  end if;

  loop
    i := i + 1;
    -- Mã = tiền tố (tối đa 5 ký tự) + 4 ký tự ngẫu nhiên A-Z0-9.
    v_try := upper(left(regexp_replace(coalesce(p_prefix, 'USER'), '[^a-zA-Z0-9]', '', 'g'), 5))
             || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4));
    begin
      insert into public.affiliate_codes (user_id, code) values (p_user_id, v_try);
      return query select v_try, true;
      return;
    exception when unique_violation then
      -- Có thể là trùng mã (thử lại) hoặc user vừa được tạo bởi request song
      -- song khác — kiểm tra lại rồi trả về mã đã có.
      select ac.code, ac.active into v_code, v_active
      from public.affiliate_codes ac where ac.user_id = p_user_id limit 1;
      if found then
        return query select v_code, v_active;
        return;
      end if;
      if i >= 8 then
        raise exception 'could not allocate unique affiliate code';
      end if;
    end;
  end loop;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_designs.sql — Thiết kế Album
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists album_designs_owner_idx on public.album_designs (owner_id, updated_at desc);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_intake.sql — Form điền thông tin trước buổi chụp
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Form điền thông tin trước buổi chụp (gửi kèm nhắc lịch qua Zalo).
-- Khách mở bằng LINK RIÊNG không cần mật khẩu (intake_token — khó đoán).
-- Dữ liệu điền lưu vào jsonb `intake`; hợp đồng PSC gồm 2 phần (nhà gái/nhà trai)
-- với SĐT, các mốc giờ và VỊ TRÍ (lat/lng + link Google Maps do khách chọn).
-- Idempotent.
-- ============================================================================

alter table public.studio_contracts add column if not exists intake_token       text unique;

alter table public.studio_contracts add column if not exists intake              jsonb;

alter table public.studio_contracts add column if not exists intake_submitted_at timestamptz;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_schedule.sql — Lịch thợ (phải chạy TRƯỚC crew_profile_show)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Lịch thợ (sổ thợ → lịch)
--
-- `crew_unavailable` vốn chỉ ghi "ngày này thợ bận" (một dòng / ngày). Lịch thợ
-- cần hơn thế: thợ đã nhận việc ngày 15/8 TỪ MẤY GIỜ ĐẾN MẤY GIỜ, và một ngày
-- có thể nhận nhiều việc. Nên mở rộng chính bảng này thay vì đẻ thêm bảng thứ
-- hai cùng ý nghĩa — dữ liệu cũ vẫn dùng được, chỉ là không có giờ (cả ngày).
--
-- Chạy trước khi deploy.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.crew_unavailable add column if not exists start_time time;

alter table public.crew_unavailable add column if not exists end_time   time;

-- Ca đêm vắt qua nửa đêm (20:00 → 08:00 hôm sau): giờ kết thúc NHỎ HƠN giờ bắt
-- đầu. Cờ này để đọc/hiển thị khỏi phải đoán.
alter table public.crew_unavailable add column if not exists overnight  boolean not null default false;

alter table public.crew_unavailable add column if not exists title      text;

-- null = thợ tự thêm; có giá trị = studio thêm hộ (studio nào thêm).
alter table public.crew_unavailable add column if not exists owner_id   uuid references public.profiles (id) on delete set null;

-- Một ngày có thể có nhiều mốc lịch → bỏ ràng buộc duy nhất theo (phone, date).
-- Chỉ số tra cứu ở dưới vẫn giữ nguyên nên truy vấn không chậm đi.
alter table public.crew_unavailable drop constraint if exists crew_unavailable_phone_date_key;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_profile_show.sql — Hồ sơ thợ & thông tin show
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Hồ sơ thợ · thông tin show · đăng ký theo studio · feed lịch
--
-- Chạy SAU crew_schedule.sql. Idempotent, chạy lại nhiều lần vô hại.
-- ─────────────────────────────────────────────────────────────────────────

-- 1) Hồ sơ thợ — studio nhập, hoặc thợ tự điền nếu studio để trống.
--    Gọn đúng những gì cần để xếp việc và trả lương; SĐT đã có sẵn trong bảng
--    và là danh tính của thợ nên không thêm gì cho nó.
alter table public.studio_crew add column if not exists email        text;

alter table public.studio_crew add column if not exists address      text;

alter table public.studio_crew add column if not exists bank_name    text;

-- tên ngân hàng của STK
alter table public.studio_crew add column if not exists bank_account text;

alter table public.studio_crew add column if not exists skills       text;

-- kỹ năng (chụp, quay, dựng…)
alter table public.studio_crew add column if not exists equipment    text;

-- thiết bị mang theo được
-- Thợ tự điền lúc nào (để studio biết dòng nào do thợ khai).
alter table public.studio_crew add column if not exists self_filled_at timestamptz;

-- 'active'  = studio đã nhận vào sổ
-- 'pending' = thợ tự đăng ký qua link của studio, chờ studio duyệt
alter table public.studio_crew add column if not exists status         text not null default 'active';

-- 2) Thông tin SHOW trên từng phân công — studio gán gì thì thợ thấy đúng thế.
--    task: chụp / quay / cả hai · side: nhà trai / nhà gái / sắp xếp sau
alter table public.contract_crew add column if not exists task       text;

alter table public.contract_crew add column if not exists side       text;

alter table public.contract_crew add column if not exists start_time time;

alter table public.contract_crew add column if not exists end_time   time;

-- 3) Nối mốc lịch với phân công: gỡ thợ khỏi hợp đồng thì mốc lịch tự biến mất
--    (on delete cascade), khỏi để lại lịch ma.
alter table public.crew_unavailable
  add column if not exists contract_crew_id uuid references public.contract_crew (id) on delete cascade;

create index if not exists crew_unavailable_assign_idx on public.crew_unavailable (contract_crew_id);

-- 4) Link đăng ký riêng của mỗi studio: /crew/<crew_token>.
--    Tách khỏi booking_token (dành cho KHÁCH đặt lịch) để hai đối tượng không
--    dùng chung một bí mật — đổi cái này không làm hỏng cái kia.
alter table public.profiles add column if not exists crew_token text unique;

-- ─────────────────────────────────────────────────────────────────────────
-- 6) Cách ly HOÀN TOÀN lịch bận theo studio.
--
-- crew_unavailable khoá theo SĐT nên một mốc vốn hiện với MỌI studio mà thợ đó
-- thuộc về. Nay mỗi mốc phải thuộc đúng một studio (owner_id), kể cả mốc thợ tự
-- báo — thợ chạy cho ba nơi thì báo bận riêng cho từng nơi.
--
-- owner_id đã có sẵn nhưng trước đây mang nghĩa "studio xếp hộ" (null = thợ tự
-- thêm), nên cần cột riêng để biết AI viết ra mốc đó — dùng cho quyền xoá: thợ
-- chỉ gỡ được mốc mình tự thêm, studio chỉ gỡ được mốc mình xếp.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crew_unavailable' and column_name = 'created_by'
  ) then
    alter table public.crew_unavailable add column created_by text not null default 'crew';
    -- Dữ liệu cũ: có owner_id nghĩa là studio đã xếp hộ.
    update public.crew_unavailable set created_by = 'studio' where owner_id is not null;
  end if;
end $$;

create index if not exists crew_unavailable_owner_idx on public.crew_unavailable (owner_id, date);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_unavailable_rls_rieng_tu.sql — Lịch thợ: chỉ đọc dòng của chính mình (SAU crew_schedule)
-- ══════════════════════════════════════════════════════════════════════════

-- Lọc theo owner_id giờ là đường đi CHÍNH của mọi truy vấn từ trình duyệt.
create index if not exists crew_unavailable_owner_date_idx
  on public.crew_unavailable (owner_id, date);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/photographer_plus_pricing.sql — Cột giá còn thiếu của gói Photographer Plus
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Photographer Plus: cột giá/hoa hồng còn thiếu
--
-- Gói photographer_plus đã tồn tại trong hệ thống nhưng thiếu 2 cột cấu hình
-- (kiểu cũ, áp cho cả tháng/năm) khiến trang chủ & affiliate không đọc được:
--   • photographer_plus_discount_percent — % giảm giá chung (trang chủ dùng).
--   • affiliate_commission_photographer_plus — % hoa hồng affiliate.
-- Chạy migration này trước khi deploy để trang chủ hiển thị giá đúng và hoa
-- hồng cho gói Photographer Plus được ghi nhận.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.site_settings add column if not exists photographer_plus_discount_percent integer not null default 0;

alter table public.site_settings add column if not exists affiliate_commission_photographer_plus int not null default 10;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/rental.sql — Phòng váy: kho trang phục & đơn thuê
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists rental_items_owner_idx on public.rental_items (owner_id, category);

create index if not exists rental_orders_owner_idx on public.rental_orders (owner_id, status);

create index if not exists rental_orders_contract_idx on public.rental_orders (contract_id);

drop trigger if exists rental_orders_set_updated_at on public.rental_orders;

create trigger rental_orders_set_updated_at
  before update on public.rental_orders
  for each row execute function public.set_updated_at();

create index if not exists rental_order_items_order_idx on public.rental_order_items (order_id);

create index if not exists rental_order_items_item_idx on public.rental_order_items (item_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/site_views.sql — Đếm lượt xem website studio
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists site_views_site_day_idx on public.site_views (site_id, day desc);

-- Không có policy insert/update cho người dùng: chỉ service-role ghi được, qua
-- hàm bump_site_view() bên dưới.

-- Tăng bộ đếm của ngày hôm nay. Dùng upsert nguyên tử nên nhiều lượt truy cập
-- cùng lúc không ghi đè nhau.
create or replace function public.bump_site_view(p_site uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.site_views (site_id, day, views)
  values (p_site, current_date, 1)
  on conflict (site_id, day) do update set views = public.site_views.views + 1;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_drive_sync.sql — Đồng bộ Google Drive cho hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

alter table public.studio_drive add column if not exists root_folder_name text;

-- Mỗi hợp đồng: thư mục Drive đã tạo + sơ đồ cây (local ↔ Drive) + mốc đồng bộ.
-- drive_tree = [{ "path": "Photo/JPG Goc", "id": "<driveFolderId>",
--                 "role": "selection"|"delivery"|null, "excluded": bool }]
alter table public.studio_contracts add column if not exists drive_folder_id text;

alter table public.studio_contracts add column if not exists drive_tree      jsonb;

alter table public.studio_contracts add column if not exists drive_synced_at timestamptz;

-- Studio chọn ngay khi TẠO hợp đồng có tạo thư mục nào không (video chọn riêng).
alter table public.studio_contracts add column if not exists drive_make_photo boolean not null default true;

alter table public.studio_contracts add column if not exists drive_make_video boolean not null default false;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_zalo.sql — Tự động nhắn Zalo theo từng studio
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists zalo_messages_owner_idx on public.zalo_messages (owner_id, created_at desc);

create index if not exists zalo_messages_pending_idx on public.zalo_messages (status) where status = 'pending';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/website_leads.sql — Lead & hội thoại từ chatbox
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists website_leads_owner_idx
  on public.website_leads (owner_id, created_at desc);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_dislikes.sql — Ảnh khách 'không thích' trong album chọn ảnh
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists dislikes_album_idx on public.dislikes (album_id);

create index if not exists dislikes_session_idx on public.dislikes (album_id, session_id);

-- Realtime cho dashboard studio (giống selections) — chỉ thêm nếu chưa publish.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'dislikes'
  ) then
    alter publication supabase_realtime add table public.dislikes;
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/lifecycle_followup.sql — Theo đuổi khách chưa chọn ảnh · hạn lưu trữ ảnh gốc · hạn hiệu lực báo giá
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- THEO ĐUỔI & VÒNG ĐỜI — ba chỗ dữ liệu bị bỏ trống khiến việc rơi vào im lặng:
--
--   1) Khách nhận link chọn ảnh rồi quên → không có mốc nào để biết đã im bao
--      lâu, nên không nhắc lại được.
--   2) Ảnh gốc trên Drive không có hạn lưu trữ → Drive đầy dần, không ai biết
--      album nào giữ được nữa.
--   3) Báo giá gửi đi không có hạn hiệu lực thực thi → khách quay lại đòi giá cũ.
--      (Cột studio_quotes.expires_at ĐÃ có sẵn trong schema nhưng chưa từng được
--      ghi hay đọc ở đâu — migration này chỉ thêm chính sách mặc định.)
--
-- Chạy 1 lần trong Supabase SQL Editor.
-- ============================================================================

-- ── 1) Vòng đời lưu trữ ảnh gốc ────────────────────────────────────────────
-- delivered_at: lần ĐẦU album chuyển sang giai đoạn giao khách. Mốc đếm hạn lưu
-- trữ tính từ đây chứ không phải created_at — album chọn ảnh có thể mở hàng
-- tháng trước khi giao.
alter table public.albums add column if not exists delivered_at timestamptz;

-- storage_until: ngày studio dự định dọn ảnh gốc khỏi Drive. null = giữ vô hạn
-- (studio đặt chính sách 0 tháng). Studio gia hạn được bất cứ lúc nào.
alter table public.albums add column if not exists storage_until date;

-- storage_notice_at: lần cuối đã nhắc studio về album này. Chống nhắc lặp mỗi
-- ngày trong suốt cửa sổ cảnh báo.
alter table public.albums add column if not exists storage_notice_at timestamptz;

-- Cron quét album sắp hết hạn: lọc theo hạn, nên đánh index theo hạn.
create index if not exists albums_storage_until_idx
  on public.albums (storage_until)
  where storage_until is not null;

-- ── 2) Chính sách của studio ───────────────────────────────────────────────
-- Giữ ảnh gốc bao nhiêu tháng sau khi giao khách. 0 = không đặt hạn (giữ mãi).
-- Mặc định 6 tháng: đủ dài cho khách in lại, đủ ngắn để Drive không phình vô hạn.
alter table public.profiles
  add column if not exists storage_months integer not null default 6;

-- Hạn hiệu lực mặc định của báo giá, tính bằng ngày kể từ lúc gửi khách.
-- 0 = không đặt hạn. Mặc định 15 ngày — đủ để khách suy nghĩ, đủ ngắn để bảng
-- giá mùa sau không bị ràng buộc bởi báo giá mùa trước.
alter table public.profiles
  add column if not exists quote_valid_days integer not null default 15;

-- ── 3) Theo đuổi khách chưa chọn ảnh ───────────────────────────────────────
-- Cột select_invited_at trên hợp đồng: lần đầu mời khách chọn ảnh. Cron dựa vào
-- đây để biết đã im lặng bao nhiêu ngày.
--
-- Vì sao không đọc thẳng zalo_messages: studio CHƯA kết nối Zalo vẫn cần thấy
-- hợp đồng đang tắc trên Tổng quan, mà lúc đó bảng zalo_messages rỗng.
alter table public.studio_contracts
  add column if not exists select_invited_at timestamptz;

-- Số lần đã nhắc lại (0–3). Tách khỏi zalo_messages vì lời nhắc có thể đi qua
-- kênh khác (thông báo trong app) chứ không riêng Zalo.
alter table public.studio_contracts
  add column if not exists select_nudges integer not null default 0;

alter table public.studio_contracts
  add column if not exists select_nudged_at timestamptz;

-- ── 4) Mốc "khách đã xem" cho báo giá đã có sẵn (viewed_at) ────────────────
-- Chỉ thêm index phục vụ cron tự đóng báo giá quá hạn.
create index if not exists studio_quotes_expiry_idx
  on public.studio_quotes (expires_at)
  where expires_at is not null;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/referral_deposit.sql — Khách giới thiệu khách · đặt cọc giữ ngày (chạy sau lifecycle_followup)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KHÁCH GIỚI THIỆU KHÁCH + ĐẶT CỌC GIỮ NGÀY
--
-- 1) Giới thiệu: đã có affiliate cho studio giới thiệu STUDIO, nhưng không có gì
--    cho KHÁCH giới thiệu KHÁCH — kênh mạnh nhất của studio ảnh cưới ở VN.
--    Nhận diện người giới thiệu bằng SĐT chứ không bằng mã sinh sẵn: khách cũ
--    nào cũng dùng được ngay, không phải phát mã cho từng người.
--
-- 2) Đặt cọc giữ ngày: khách đặt lịch xong studio mới liên hệ, mà mùa cưới khách
--    hỏi 3–4 studio cùng lúc. Cho chuyển cọc ngay lúc đặt thì ngày mới thật sự
--    được giữ.
--
-- Chạy 1 lần trong Supabase SQL Editor. Chạy SAU lifecycle_followup.sql.
-- ============================================================================

-- ── 1) Chính sách của studio ───────────────────────────────────────────────
-- Thưởng cho NGƯỜI GIỚI THIỆU khi khách mới chốt hợp đồng (VND). 0 = tắt.
alter table public.profiles
  add column if not exists referral_reward integer not null default 0;

-- Ưu đãi cho KHÁCH MỚI được giới thiệu (VND) — hiện ngay trên form đặt lịch để
-- khách có lý do nhập SĐT người giới thiệu. 0 = không có ưu đãi.
alter table public.profiles
  add column if not exists referral_discount integer not null default 0;

-- Cọc giữ ngày (VND). 0 = tắt, form đặt lịch không hiện bước chuyển cọc.
alter table public.profiles
  add column if not exists booking_deposit integer not null default 0;

-- ── 2) Cọc giữ ngày trên yêu cầu đặt lịch ──────────────────────────────────
-- Số tiền cọc CHỐT LẠI lúc khách đặt. Lưu riêng chứ không đọc lại
-- profiles.booking_deposit khi hiển thị: studio đổi chính sách sau đó không
-- được phép làm đổi số tiền của một yêu cầu đã gửi đi.
alter table public.studio_bookings add column if not exists deposit_amount integer;

-- none     — studio tắt cọc, hoặc khách chọn không cọc
-- awaiting — đã hiện QR, đang chờ khách chuyển
-- paid     — khách báo đã chuyển (kèm ảnh), CHỜ studio xác nhận
-- confirmed— studio đã đối chiếu và xác nhận nhận được tiền
alter table public.studio_bookings add column if not exists deposit_status text not null default 'none'
  check (deposit_status in ('none', 'awaiting', 'paid', 'confirmed'));

alter table public.studio_bookings add column if not exists deposit_proof_url text;

alter table public.studio_bookings add column if not exists deposit_paid_at timestamptz;

-- Mã nội dung chuyển khoản (vd "COC-7F3A"). Ngắn, không dấu, dễ đọc trên sao kê
-- ngân hàng — đây là thứ studio dùng để đối chiếu.
alter table public.studio_bookings add column if not exists deposit_code text;

-- Token riêng để khách quay lại trang cọc mà không phải đặt lịch lại. KHÔNG
-- dùng id: id lộ ra là đoán được các bản ghi khác.
alter table public.studio_bookings add column if not exists deposit_token text unique;

create index if not exists studio_bookings_deposit_token_idx
  on public.studio_bookings (deposit_token) where deposit_token is not null;

-- SĐT người giới thiệu, lưu ngay trên yêu cầu đặt lịch để studio thấy nguồn
-- khách kể cả khi chưa tạo bản ghi giới thiệu.
alter table public.studio_bookings add column if not exists referrer_phone text;

create index if not exists studio_referrals_owner_idx
  on public.studio_referrals (owner_id, status, created_at desc);

-- Một yêu cầu đặt lịch chỉ sinh ĐÚNG MỘT bản ghi giới thiệu, kể cả khi API bị
-- gọi lặp (khách bấm gửi hai lần, mạng lỗi rồi thử lại).
create unique index if not exists studio_referrals_booking_uniq
  on public.studio_referrals (booking_id) where booking_id is not null;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/activity_tracking.sql — Bộ đếm hoạt động tài khoản (lần cuối mở app, số ngày dùng)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- BỘ ĐẾM HOẠT ĐỘNG TÀI KHOẢN
--
-- Vì sao cần: admin mstudo không có cách nào biết một studio còn dùng phần mềm
-- hay đã bỏ. Cột created_at chỉ nói lúc họ đăng ký, còn plan_expires_at chỉ nói
-- họ trả tiền tới bao giờ — cả hai đều không nói họ CÓ MỞ APP hay không. Kết quả
-- là không phân biệt được tài khoản đang dùng thật với tài khoản đăng ký rồi bỏ.
--
-- Đo bằng SỐ NGÀY có hoạt động, không phải số lượt mở. Một người mở 50 lần trong
-- một ngày không "dùng nhiều" hơn người mở đúng một lần mỗi ngày suốt 50 ngày —
-- đếm lượt sẽ thưởng nhầm cho hành vi bồn chồn thay vì thói quen dùng đều.
--
-- Chạy 1 lần trong Supabase SQL Editor.
-- ============================================================================

-- Lần cuối tài khoản mở khu quản lý. null = chưa mở lần nào kể từ khi có bộ đếm.
alter table public.profiles add column if not exists last_active_at timestamptz;

-- Ngày (giờ VN) của lần hoạt động gần nhất. Lưu riêng dạng date để biết "đã sang
-- ngày mới chưa" bằng một phép so, không phải tính lại múi giờ mỗi lần ghi.
alter table public.profiles add column if not exists last_active_day date;

-- Tổng số NGÀY KHÁC NHAU có hoạt động. Đây là con số dùng để đánh giá độ gắn bó.
alter table public.profiles add column if not exists active_days integer not null default 0;

-- Tổng số phiên (mỗi lần mở app sau ít nhất 15 phút im lặng tính là một phiên).
-- Giữ để so với active_days: nhiều phiên trên ít ngày = dùng dồn dập rồi bỏ.
alter table public.profiles add column if not exists visit_count integer not null default 0;

-- Admin lọc "ai đã im lặng lâu nhất" → sắp theo cột này, nên đánh index.
-- nulls first để tài khoản CHƯA BAO GIỜ mở app nổi lên đầu — đó chính là nhóm
-- cần gọi điện trước.
create index if not exists profiles_last_active_idx
  on public.profiles (last_active_at desc nulls first);

-- ── KHÔNG cấp quyền UPDATE các cột này cho `authenticated` ──────────────────
-- Cố ý: migrations/c1_profiles_column_grants.sql đã thu hồi UPDATE toàn bảng và
-- chỉ cấp lại theo cột. Bộ đếm hoạt động CHỈ được ghi từ máy chủ qua service-role
-- (src/app/api/activity/ping). Cấp cho client thì người dùng tự bơm số của mình,
-- và số liệu để ra quyết định kinh doanh mà bịa được thì vô dụng.


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_appointments.sql — Lịch studio: lịch trang điểm / thử đồ / tư vấn, phòng & nguồn lực
-- ══════════════════════════════════════════════════════════════════════════

-- Tra cứu chính: lịch tuần của một studio (owner + khoảng ngày).
create index if not exists studio_appointments_owner_idx
  on public.studio_appointments (owner_id, appt_date);

-- Lịch trình của một hợp đồng (cổng khách + màn chi tiết hợp đồng).
create index if not exists studio_appointments_contract_idx
  on public.studio_appointments (contract_id, appt_date);

-- "Việc hôm nay của tôi" ở cổng nhân viên.
create index if not exists studio_appointments_staff_idx
  on public.studio_appointments (staff_id, appt_date);

create index if not exists studio_appointments_crew_idx
  on public.studio_appointments (crew_id, appt_date);

create index if not exists studio_rooms_owner_idx on public.studio_rooms (owner_id, position);

-- ============================================================================
-- Thông báo: ba loại mới của cổng nhân viên (nhắc lịch, hợp đồng đổi, phân công).
-- `studio_notifications.kind` là text KHÔNG có check constraint nên không phải
-- sửa gì ở DB — ghi lại đây để người đọc migration biết ba khoá này tồn tại:
--   schedule_reminder | contract_changed | assigned
-- (nhãn & icon: NOTIFICATION_KIND_META trong src/lib/types.ts)
-- ============================================================================


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_branches.sql — Chi nhánh studio: nhiều cơ sở trong một tài khoản (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists studio_branches_owner_idx on public.studio_branches (owner_id, position);

-- ============================================================================
-- Cột branch_id trên những bảng THẬT SỰ thuộc về một cơ sở.
--
-- `on delete set null` ở mọi nơi: xoá một chi nhánh KHÔNG được xoá theo hợp
-- đồng, lịch hay khoản thu chi của nó — dữ liệu chỉ quay về trạng thái "chưa
-- gán". Đây là ràng buộc quan trọng nhất của cả migration này.
--
-- Cố ý KHÔNG thêm branch_id vào: albums/photos (thư viện dùng chung),
-- studio_pricelist / studio_packages / studio_services (bảng giá và điều khoản
-- chung toàn studio), contract_* (đã thuộc hợp đồng, hợp đồng đã có chi nhánh),
-- studio_notifications (thông báo của chủ tài khoản).
-- ============================================================================

alter table public.studio_contracts    add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

alter table public.studio_bookings     add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

alter table public.studio_expenses     add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

alter table public.studio_equipment    add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

alter table public.studio_crew         add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

-- Báo giá: cần chi nhánh vì vai trò "Toàn quyền chi nhánh" bị ghim phạm vi, mà
-- báo giá là thông tin thương mại — để chung thì người phụ trách cơ sở A đọc
-- được giá chào của cơ sở B. `quote-convert` chuyển giá trị này sang hợp đồng.
alter table public.studio_quotes       add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;

-- Hai bảng dưới đến từ migration studio_appointments.sql — bọc trong khối điều
-- kiện để chạy được cả khi migration đó CHƯA chạy (thứ tự hai file không quan
-- trọng, và studio nào chưa dùng Lịch studio vẫn cài được chi nhánh).
do $$
begin
  if to_regclass('public.studio_appointments') is not null then
    alter table public.studio_appointments add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;
    create index if not exists studio_appointments_branch_idx on public.studio_appointments (branch_id, appt_date);
  end if;
  if to_regclass('public.studio_rooms') is not null then
    alter table public.studio_rooms add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;
    create index if not exists studio_rooms_branch_idx on public.studio_rooms (branch_id, position);
  end if;
  if to_regclass('public.rental_items') is not null then
    alter table public.rental_items add column if not exists branch_id uuid references public.studio_branches (id) on delete set null;
    create index if not exists rental_items_branch_idx on public.rental_items (branch_id, category);
  end if;
end $$;

-- Chỉ số theo (chi nhánh, ngày): mọi màn lọc theo chi nhánh đều kèm khoảng ngày.
create index if not exists studio_contracts_branch_idx on public.studio_contracts (branch_id, event_date);

create index if not exists studio_bookings_branch_idx  on public.studio_bookings (branch_id, created_at);

create index if not exists studio_expenses_branch_idx  on public.studio_expenses (branch_id, spent_at);

create index if not exists studio_quotes_branch_idx    on public.studio_quotes (branch_id, created_at);

-- ============================================================================
-- Nhân viên thuộc chi nhánh nào.
--
-- Đặt trên `profiles` chứ không phải bảng nối riêng: một nhân viên làm ở MỘT cơ
-- sở (đó là ý nghĩa của "chi nhánh"); ai chạy nhiều nơi thì để trống và họ thấy
-- toàn studio.
--
-- CHÚ Ý BẢO MẬT: vá C1 (c1_profiles_column_grants.sql) đã thu hồi quyền UPDATE
-- toàn bảng profiles của `authenticated` và chỉ cấp lại một danh sách cột an
-- toàn. Cột này CỐ Ý không nằm trong danh sách đó — nếu cấp, một nhân viên có
-- thể tự đổi chi nhánh của mình. Việc gán chi nhánh đi qua service-role ở
-- /api/studio/staff, giống như gán vai trò.
-- ============================================================================
alter table public.profiles add column if not exists studio_branch_id uuid references public.studio_branches (id) on delete set null;

create index if not exists profiles_studio_branch_idx on public.profiles (studio_branch_id);

-- ── Kiểm tra sau khi chạy ────────────────────────────────────────────────────
-- select table_name from information_schema.columns
-- where table_schema='public' and column_name in ('branch_id','studio_branch_id')
-- order by table_name;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/upgrade_payment.sql — Thanh toán gói dịch vụ: QR chuyển khoản, studio báo đã chuyển, admin xác nhận
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Thanh toán gói dịch vụ MStudo bằng chuyển khoản (VietQR)
--
-- Luồng: studio chọn gói → trang thanh toán hiện mã QR đúng số tiền + nội dung
-- riêng của yêu cầu đó → studio chuyển rồi bấm "Tôi đã chuyển khoản" → admin
-- nhận thông báo đẩy → admin đối chiếu sao kê rồi bấm "Đã nhận tiền" (tự nâng
-- cấp gói) hoặc "Chưa nhận được" (giao dịch thất bại).
--
-- KHÔNG có cổng thanh toán tự động, và đó là cố ý — giống hệt cọc giữ ngày của
-- studio: "studio BÁO đã chuyển" tách hẳn khỏi "MStudo ĐÃ NHẬN". Tiền chỉ được
-- coi là nhận khi người thật nhìn thấy nó trong sao kê.
-- ============================================================================

alter table public.upgrade_requests
  add column if not exists payment_status text not null default 'none';

-- Ràng buộc rời để chạy lại được trên DB đã có cột.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'upgrade_requests_payment_status_check'
  ) then
    alter table public.upgrade_requests
      add constraint upgrade_requests_payment_status_check
      check (payment_status in ('none', 'awaiting_confirm', 'paid', 'failed'));
  end if;
end $$;

-- Nội dung chuyển khoản của yêu cầu này ("MS-4K7Q") — admin dò sao kê bằng nó.
alter table public.upgrade_requests add column if not exists payment_code text;

-- Số tiền CHỐT phía máy chủ lúc tạo yêu cầu (đã trừ giảm giá). Cột `amount` cũ
-- nhận từ trình duyệt nên không tin được để thu tiền.
alter table public.upgrade_requests add column if not exists payment_amount integer;

alter table public.upgrade_requests add column if not exists declared_at timestamptz;

alter table public.upgrade_requests add column if not exists reviewed_at timestamptz;

alter table public.upgrade_requests add column if not exists reviewed_by uuid references auth.users (id) on delete set null;

alter table public.upgrade_requests add column if not exists review_note text;

create unique index if not exists upgrade_requests_payment_code_key
  on public.upgrade_requests (payment_code) where payment_code is not null;

create index if not exists upgrade_requests_payment_status_idx
  on public.upgrade_requests (payment_status, created_at desc);

-- ============================================================================
-- Tài khoản NHẬN tiền của MStudo — nguồn của mã QR trên trang thanh toán.
-- site_settings đọc công khai được, nhưng số tài khoản nhận tiền vốn đã in trên
-- mọi mã QR gửi cho studio nên không phải bí mật.
-- ============================================================================
alter table public.site_settings add column if not exists pay_bank_bin     text;

alter table public.site_settings add column if not exists pay_bank_account text;

alter table public.site_settings add column if not exists pay_bank_holder  text;

alter table public.site_settings add column if not exists pay_bank_name    text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_phone_digits.sql — Tra thợ theo SĐT bằng chỉ mục (bỏ quét toàn bảng ở cổng /crew)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Tra thợ theo SĐT bằng CHỈ MỤC thay vì quét cả bảng
--
-- Vấn đề: SĐT trong sổ thợ lưu đúng như người ta gõ ("0912 345 678", "+84912…"),
-- nên cổng /crew không .eq() được, đành TẢI TOÀN BỘ contract_crew của MỌI studio
-- rồi lọc bằng JavaScript. Mỗi lần một thợ mở cổng là một lần đọc cả bảng — chi
-- phí tăng theo số studio trên nền tảng chứ không theo số việc của thợ đó, và
-- dữ liệu studio khác (tên khách, địa điểm) bị kéo vào bộ nhớ tiến trình dù
-- không bao giờ được trả ra.
--
-- Cách sửa: thêm cột SINH TỰ ĐỘNG chứa SĐT chỉ-số + chỉ mục trên nó. Postgres
-- tự cập nhật mỗi khi phone đổi, app chỉ việc .eq("phone_digits", …).
-- ============================================================================

alter table public.contract_crew
  add column if not exists phone_digits text
  generated always as (regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')) stored;

create index if not exists contract_crew_phone_digits_idx
  on public.contract_crew (phone_digits);

alter table public.studio_crew
  add column if not exists phone_digits text
  generated always as (regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')) stored;

create index if not exists studio_crew_phone_digits_idx
  on public.studio_crew (phone_digits);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_deposit_percent.sql — % cọc hợp đồng do studio tự đặt
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- % cọc hợp đồng do studio tự đặt
--
-- Trước đây mức cọc mặc định của một hợp đồng viết cứng 25% trong mã nguồn
-- (làm tròn lên bội của 500k, tối thiểu 500k). Mỗi studio một chính sách —
-- người lấy 30%, người lấy 50% với hợp đồng cưới — nên con số này phải nằm ở
-- chỗ studio sửa được, cạnh cọc giữ ngày và hạn giữ ảnh trong "Chính sách
-- studio".
--
-- 0 = TẮT gợi ý cọc (studio tự nhập số tiền từng đợt).
-- ============================================================================

alter table public.profiles
  add column if not exists contract_deposit_percent smallint not null default 25;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_contract_deposit_percent_check') then
    alter table public.profiles
      add constraint profiles_contract_deposit_percent_check
      check (contract_deposit_percent >= 0 and contract_deposit_percent <= 100);
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/inbox_unified.sql — Hộp thư hợp nhất: gom tin Zalo/Facebook/Instagram/website về một chỗ
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — HỘP THƯ HỢP NHẤT (một chỗ trả lời khách từ mọi mạng xã hội).
--
-- Khách nhắn từ Zalo OA, Zalo cá nhân, Facebook Messenger, Instagram DM hay
-- chatbox website đều đổ về cùng một hộp thư. AI trả lời trước; nhân viên bấm
-- "Tôi tiếp quản" thì AI im, người trả lời tiếp trong cùng khung chat đó.
--
-- BỐN BẢNG, đọc theo thứ tự phễu:
--   inbox_channels      — studio đã nối những kênh nào (1 dòng = 1 trang/OA/tài khoản)
--   inbox_contacts      — người nhắn, định danh theo (kênh, id trên nền tảng đó)
--   inbox_conversations — một cuộc trò chuyện với một người trên một kênh
--   inbox_messages      — từng tin, cả tin vào lẫn tin ra
--
-- PHÂN QUYỀN
--   Ba bảng sau: RLS `is_studio_member(owner_id)` — cả studio đọc/ghi được, vì
--   trực điện thoại là việc tập thể (khác `studio_zalo` chỉ chủ studio).
--   `inbox_channels` thì KHOÁ hẳn anon/authenticated: mỗi dòng chứa page access
--   token của Facebook/Instagram → chỉ service-role đọc. Dashboard xem trạng
--   thái kênh qua API (đã lọc bí mật), không đọc thẳng bảng.
--
-- Chạy được nhiều lần (idempotent).
-- ============================================================================

-- Hàm kiểm tra thành viên studio (khai lại cho chắc — DB cũ có thể chưa có).
create or replace function public.is_studio_member(target uuid)
returns boolean language sql security definer stable set search_path = public as $$
  -- Chỉ tài khoản ĐANG HOẠT ĐỘNG (và chủ studio của nó cũng vậy) — bản đầy đủ,
  -- kèm lý do, ở migrations/phan_quyen_vai_tro_hop_dong.sql. Giữ các bản khai lại
  -- giống hệt nhau: chạy lại một file cũ không được làm mất kiểm tra is_active.
  select
    exists (
      select 1 from public.profiles me
      where me.id = auth.uid()
        and me.is_active
        and (
          target = me.id
          or (me.studio_owner_id = target
              and exists (select 1 from public.profiles o where o.id = target and o.is_active))
        )
    )
    or public.is_admin();
$$;

create index if not exists inbox_channels_owner_idx on public.inbox_channels (owner_id);

create index if not exists inbox_contacts_owner_idx on public.inbox_contacts (owner_id);

create index if not exists inbox_conversations_owner_idx
  on public.inbox_conversations (owner_id, last_message_at desc);

create index if not exists inbox_conversations_unread_idx
  on public.inbox_conversations (owner_id) where unread > 0;

create index if not exists inbox_messages_conv_idx
  on public.inbox_messages (conversation_id, created_at);

-- Webhook của Facebook/Zalo bắn lại tin cũ khi ta trả lời chậm → khoá theo id gốc.
create unique index if not exists inbox_messages_external_uidx
  on public.inbox_messages (conversation_id, external_id) where external_id is not null;

-- ── Realtime: khung chat tự chạy khi có tin mới ─────────────────────────────
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'inbox_messages'
    ) then
      alter publication supabase_realtime add table public.inbox_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'inbox_conversations'
    ) then
      alter publication supabase_realtime add table public.inbox_conversations;
    end if;
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/inbox_tiktok.sql — Hộp thư: thêm kênh TikTok (chạy SAU inbox_unified)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MStudo — Thêm kênh TIKTOK vào hộp thư hợp nhất.
--
-- TikTok nối qua CẦU NỐI chứ không phải webhook thẳng: TikTok Business
-- Messaging API còn ở giai đoạn beta và trên thực tế đi qua các đối tác nhắn
-- tin được TikTok công nhận. Cầu nối đẩy tin vào /api/inbox/ingest; MStudo gửi
-- ra bằng cách POST tới URL cầu nối (lưu mã hoá trong inbox_channels.secret,
-- không cần cột mới).
--
-- Vì vậy migration này chỉ phải nới ĐÚNG MỘT ràng buộc: danh sách nền tảng hợp
-- lệ. Toàn bộ bảng, RLS và chỉ mục của hộp thư giữ nguyên.
--
-- Chạy SAU inbox_unified.sql. Chạy được nhiều lần (idempotent) — và nếu bạn cài
-- mới hoàn toàn thì inbox_unified.sql đã có sẵn 'tiktok', migration này chỉ dựng
-- lại đúng ràng buộc đó, không đổi gì.
-- ============================================================================

do $$
begin
  if to_regclass('public.inbox_channels') is null then
    raise notice 'bỏ qua: chưa có bảng inbox_channels — chạy inbox_unified.sql trước';
    return;
  end if;

  -- Ràng buộc inline trong `create table` được Postgres tự đặt tên
  -- <bảng>_<cột>_check. Bỏ rồi tạo lại với danh sách đã có 'tiktok'.
  alter table public.inbox_channels drop constraint if exists inbox_channels_platform_check;
  alter table public.inbox_channels add constraint inbox_channels_platform_check
    check (platform in ('website', 'zalo_oa', 'zalo_personal', 'facebook', 'instagram', 'tiktok'));

  raise notice 'inbox_channels: đã cho phép platform = tiktok';
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/danh_gia_khach.sql — Đánh giá khách: studio duyệt & trả lời (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- ĐÁNH GIÁ KHÁCH — studio xem, duyệt và TRẢ LỜI được
--
-- Bảng `feedback` đã có sẵn từ schema.sql: khách gửi cảm nhận ở cuối trang album
-- giao khách, website studio đọc ra để khoe. Thiếu ba thứ khiến nó gần như vô
-- dụng với chủ studio:
--
--   1. Không có chỗ nào trong khu quản lý để XEM — dữ liệu nằm im trong bảng.
--   2. `approved` mặc định `true`, nên một đánh giá 1 sao lên thẳng trang chủ
--      trước khi studio kịp biết. Đổi mặc định thành `false`: từ nay đánh giá
--      phải được duyệt mới hiện. Hàng CŨ giữ nguyên trạng thái đang có —
--      `alter column … set default` chỉ áp cho bản ghi mới, không đụng dữ liệu
--      đã lên website (nếu ép hết về chờ duyệt thì mọi studio đang chạy sẽ mất
--      sạch đánh giá trên trang chủ trong một đêm).
--   3. Không trả lời được. Một lời cảm ơn dưới đánh giá là thứ khách hàng sau
--      đọc nhiều nhất, nên `reply` hiện CÔNG KHAI cùng đánh giá.
--
-- Không thêm `owner_id`: policy sẵn có đã nối qua `albums` để xác định chủ, và
-- màn quản lý đọc bằng inner-join đúng đường đó. Thêm cột trùng nghĩa chỉ tạo
-- thêm một nguồn sự thật nữa phải giữ đồng bộ.
--
-- Chạy 1 lần trong Supabase SQL Editor.
-- ============================================================================

-- ── Kiểm tra điều kiện trước ────────────────────────────────────────────────
-- Migration chỉ VÁ bảng đã có. Thiếu bảng nền thì Postgres chỉ nói
-- `42P01: relation "..." does not exist` — đúng, nhưng không nói phải làm gì.
-- Khối này nói thẳng. (Chạy qua setup-all.sql thì khối `do $$` rơi vào PHẦN 2,
-- tức là SAU khi PHẦN 1 đã tạo hết bảng, nên nó luôn qua.)
do $$
declare thieu text[] := '{}';
begin
  if to_regclass('public.feedback') is null then thieu := thieu || 'feedback'::text; end if;
  if array_length(thieu, 1) > 0 then
    raise exception E'Thiếu bảng: %.\n\nProject chưa có schema nền của bản 2.0 nên migration không vá vào đâu được.\nChạy MỘT file duy nhất: supabase/setup-all.sql — nó gồm cả schema nền lẫn chính migration này,\nvà mọi câu lệnh đều "if not exists" nên không xoá gì của project đang chạy.\n\nMuốn biết project đang thiếu những gì: chạy supabase/kiem-tra-truoc-khi-chay-migration.sql',
      array_to_string(thieu, ', ');
  end if;
end $$;

alter table public.feedback
  add column if not exists reply        text,
  add column if not exists replied_at   timestamptz,
  -- Dấu vết studio ĐÃ QUYẾT về hàng này (bấm duyệt hoặc bấm ẩn). Cần một cột
  -- RIÊNG chứ không dùng ké `replied_at`: "chờ duyệt" và "đã ẩn" trong DB đều
  -- là approved=false, mà studio hoàn toàn có thể trả lời một đánh giá xấu rồi
  -- vẫn chưa quyết cho hiện hay không — dùng ké thì hàng đó tự nhảy sang "đã
  -- ẩn" chỉ vì được trả lời.
  add column if not exists moderated_at timestamptz;

-- Hàng CŨ: đang hiện trên website nghĩa là studio (theo mặc định trước đây) đã
-- để nó hiện — đánh dấu đã quyết luôn, để chúng không đổ hết vào tab "Chờ
-- duyệt" ngay lần đầu studio mở màn hình.
update public.feedback set moderated_at = coalesce(moderated_at, created_at) where approved;

-- Từ nay: đánh giá mới phải được studio duyệt mới lên website.
alter table public.feedback alter column approved set default false;

-- Màn quản lý lọc theo trạng thái duyệt và xếp mới nhất trước; trang album đọc
-- theo album. Khoá ngoại KHÔNG tự tạo chỉ mục trong Postgres nên phải khai tay.
create index if not exists feedback_album_idx on public.feedback (album_id, created_at desc);

create index if not exists feedback_approved_idx on public.feedback (approved, created_at desc);

create index if not exists feedback_moderation_idx on public.feedback (approved, moderated_at);

-- Policy giữ nguyên như schema.sql: công khai đọc bản đã duyệt, chủ album (và
-- admin) toàn quyền. `reply` đi theo hàng nên tự hiện công khai cùng đánh giá —
-- đúng ý: lời studio trả lời là để khách sau đọc.


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/nguon_khach.sql — Nguồn khách & phễu chuyển đổi (chạy SAU website_leads)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- NGUỒN KHÁCH & PHỄU CHUYỂN ĐỔI
--
-- `studio_contracts.source` đã có từ trước (schema.sql) và màn Thu chi đã gom
-- doanh thu theo nguồn. Vấn đề: cột đó phải GÕ TAY, mà lúc lập hợp đồng thì
-- không ai nhớ ba tuần trước khách bấm vào quảng cáo nào — nên nó gần như luôn
-- rỗng và biểu đồ theo nguồn gần như luôn trống.
--
-- Migration này vá đúng ba chỗ làm đứt chuỗi:
--
--   1. Yêu cầu đặt lịch KHÔNG ghi nguồn. Đây mới là lúc biết được: trình duyệt
--      của khách đang mang sẵn utm_* / fbclid / referrer.
--   2. Lead từ chatbox cũng vậy. (`website_leads.source` đã có nhưng mang nghĩa
--      KHÁC — "site nào" — nên kênh tiếp thị phải là một cột riêng `channel`,
--      không được đè lên.)
--   3. Bấm "Tạo hợp đồng" từ một yêu cầu đặt lịch thì nguồn RƠI MẤT: hợp đồng
--      mới không giữ lại gì nối về yêu cầu gốc. `booking_id` nối lại chuỗi để
--      đếm được phễu khách hỏi → đặt lịch → hợp đồng.
--
-- Chỉ lưu nhãn kênh + tham số quảng cáo thô. KHÔNG cookie, không id theo dõi,
-- không lịch sử duyệt web.
--
-- Chạy 1 lần trong Supabase SQL Editor.
-- ============================================================================

-- ── Kiểm tra điều kiện trước ────────────────────────────────────────────────
-- Migration chỉ VÁ bảng đã có. Thiếu bảng nền thì Postgres chỉ nói
-- `42P01: relation "..." does not exist` — đúng, nhưng không nói phải làm gì.
-- Khối này nói thẳng. (Chạy qua setup-all.sql thì khối `do $$` rơi vào PHẦN 2,
-- tức là SAU khi PHẦN 1 đã tạo hết bảng, nên nó luôn qua.)
do $$
declare thieu text[] := '{}';
begin
  if to_regclass('public.studio_bookings') is null then thieu := thieu || 'studio_bookings'::text; end if;
  if to_regclass('public.website_leads') is null then thieu := thieu || 'website_leads'::text; end if;
  if to_regclass('public.studio_contracts') is null then thieu := thieu || 'studio_contracts'::text; end if;
  if array_length(thieu, 1) > 0 then
    raise exception E'Thiếu bảng: %.\n\nProject chưa có schema nền của bản 2.0 nên migration không vá vào đâu được.\nChạy MỘT file duy nhất: supabase/setup-all.sql — nó gồm cả schema nền lẫn chính migration này,\nvà mọi câu lệnh đều "if not exists" nên không xoá gì của project đang chạy.\n\nMuốn biết project đang thiếu những gì: chạy supabase/kiem-tra-truoc-khi-chay-migration.sql',
      array_to_string(thieu, ', ');
  end if;
end $$;

-- 1. Yêu cầu đặt lịch -------------------------------------------------------
alter table public.studio_bookings
  add column if not exists source       text,   -- facebook | referral | google | walk_in | returning | other
  add column if not exists utm          jsonb,  -- {source,medium,campaign,content,term} thô
  add column if not exists landing_path text;

-- trang khách đang đứng lúc gửi

create index if not exists studio_bookings_source_idx
  on public.studio_bookings (owner_id, source);

-- 2. Lead từ chatbox --------------------------------------------------------
alter table public.website_leads
  add column if not exists channel text,  -- kênh tiếp thị (KHÁC cột `source` = site nào)
  add column if not exists utm     jsonb;

create index if not exists website_leads_channel_idx
  on public.website_leads (owner_id, channel);

-- 3. Nối hợp đồng về yêu cầu đặt lịch đã sinh ra nó --------------------------
-- `on delete set null`: studio xoá một yêu cầu đặt lịch cũ thì hợp đồng (và
-- tiền của nó) phải sống tiếp, chỉ mất phần quy nguồn.
alter table public.studio_contracts
  add column if not exists booking_id uuid references public.studio_bookings (id) on delete set null;

create index if not exists studio_contracts_booking_idx
  on public.studio_contracts (booking_id);

create index if not exists studio_contracts_source_idx
  on public.studio_contracts (owner_id, source);

-- RLS: cả ba bảng đã bật sẵn với policy owner/admin — cột mới đi theo hàng nên
-- không cần policy riêng.


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_selection_done.sql — Mốc 'khách đã chọn xong ảnh' trên album
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Mốc "KHÁCH ĐÃ CHỌN XONG" cho album.
--
-- VÌ SAO
-- Khách bấm nút "Đã chọn xong" trên trang album thì studio nhận được chuông +
-- push + Zalo (xem src/app/api/a/[slug]/done/route.ts) — nhưng CHÍNH ALBUM thì
-- không ghi lại gì cả. Hệ quả: mở Thư viện album ra, không có cách nào phân
-- biệt "khách đang chọn dở" với "khách đã chốt, tới lượt mình lọc ảnh". Một
-- thông báo lướt qua rồi trôi mất là không đủ — thứ studio cần là NHÌN VÀO
-- THƯ VIỆN là thấy album nào đến lượt mình.
--
-- Cột này biến việc đó thành trạng thái bền: có mốc ⇒ album được đẩy lên đầu
-- thư viện và đeo nhãn "Khách đã chọn xong".
--
-- Vì sao là timestamptz chứ không phải boolean: còn dùng để xếp album nào chốt
-- trước lên trước, và để biết khách chốt lúc nào khi cần đối chiếu.
--
-- Khách bấm lại lần nữa (chọn thêm ảnh rồi chốt lại) thì mốc được CẬP NHẬT
-- sang lần mới nhất — đúng ý "album này vừa mới chốt", chứ không giữ lần đầu.
--
-- AN TOÀN KHI CHẠY LẠI: chỉ thêm cột, không sửa dữ liệu cũ. Album đã chốt từ
-- trước ngày chạy migration sẽ có mốc NULL (không có cách nào truy ngược) —
-- chúng nằm đúng chỗ cũ trong thư viện cho tới khi khách chốt lần sau.
-- ============================================================================

alter table albums add column if not exists selection_done_at timestamptz;

-- Thư viện lọc/sắp theo cột này cho từng chủ album.
create index if not exists albums_selection_done_idx
  on albums (owner_id, selection_done_at desc nulls last);

comment on column albums.selection_done_at is
  'Lần gần nhất khách bấm "Đã chọn xong" trên trang album. NULL = chưa chốt.';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/watermark_opt_in.sql — Watermark phải do studio TỰ BẬT, không mặc định bật
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Đóng dấu chìm chuyển thành TỰ CHỌN (opt-in) thay vì mặc định bật.
--
-- VÌ SAO
-- Cột `albums.watermark_enabled` trước đây `default true`, nên MỌI album chọn
-- ảnh đều bật watermark kể cả khi studio không hề chạm vào cài đặt đó. Hệ quả
-- về băng thông rất lớn:
--
--   Có watermark   khách bấm tải → ảnh 2560px phải chảy qua máy chủ (canvas /
--                  nay là /api/img/watermark cần đọc được pixel, mà Google
--                  Drive không gửi header CORS nên không chuyển hướng được).
--   Không watermark khách bấm tải → 302 thẳng sang Google Drive.
--                  Máy chủ tốn ĐÚNG 0 byte.
--
-- Đo trên Vercel: Fast Origin Transfer 11,54 GB / 10 GB, gần như toàn bộ dồn
-- vào 4 ngày có người tải album hàng loạt (một ngày 4,42 GB đi ra).
--
-- Cột `watermark_delivery` (gallery giao hàng) vốn đã `default false` — đúng
-- rồi, không đụng tới.
--
-- TÌNH TRẠNG: đã chạy trên production ngày 17/08/2026 — cả phần đổi mặc định
-- lẫn phần tắt cho album cũ (92 album selection đều về false). File giữ lại để
-- bản cài mới và môi trường thử có cùng trạng thái.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

-- 1. Album mới từ nay mặc định KHÔNG đóng dấu. Studio muốn thì tự bật trong
--    phần cài đặt album.
alter table public.albums alter column watermark_enabled set default false;

-- ============================================================================
-- 2. (TUỲ CHỌN — ĐỌC KỸ TRƯỚC KHI CHẠY) Tắt watermark cho album ĐANG CÓ.
--
-- Phần trên chỉ đổi mặc định cho album TẠO MỚI. Các album đã tạo vẫn giữ
-- watermark_enabled = true, nên vẫn tiếp tục tốn băng thông.
--
-- Vấn đề: không phân biệt được chắc chắn "studio cố ý bật" với "nó tự bật do
-- mặc định cũ". Cách phỏng đoán hợp lý nhất là nhìn `watermark_text`:
--   • watermark_text IS NULL  → studio chưa từng gõ chữ riêng, gần như chắc
--                               chắn chưa bao giờ mở cài đặt này ra
--   • watermark_text có giá trị → studio đã chủ động cấu hình, ĐỪNG tắt
--
-- Xem trước sẽ ảnh hưởng bao nhiêu album:
--
--     select count(*) filter (where watermark_text is null)  as se_tat,
--            count(*) filter (where watermark_text is not null) as giu_nguyen
--     from public.albums
--     where watermark_enabled = true and phase = 'selection';
--
-- Thấy số hợp lý rồi thì bỏ dấu chú thích ở khối dưới và chạy:
--
-- update public.albums
--    set watermark_enabled = false
--  where watermark_enabled = true
--    and phase = 'selection'
--    and watermark_text is null;
--
-- Muốn tắt sạch không chừa album nào (kể cả studio đã cấu hình) thì bỏ dòng
-- `and watermark_text is null`. Cân nhắc: làm vậy là gỡ lớp bảo vệ ảnh mà một
-- số studio thật sự cần — nên báo cho họ trước.
--
-- Đảo ngược lúc nào cũng được: studio tự bật lại trong cài đặt album, hoặc
--     update public.albums set watermark_enabled = true where id = '<id>';
-- ============================================================================


-- ============================================================================
-- 3. Gallery giao hàng (`watermark_delivery`) — 17/08/2026
--
-- Cột này vốn đã `default false`, nhưng vẫn phải rà: gallery giao hàng là nơi
-- khách tải ảnh NHIỀU NHẤT (download_enabled bật mặc định), nên một album bật
-- đóng dấu ở đây tốn băng thông hơn hẳn một album chọn ảnh.
--
-- Đo được lúc rà: 47 album delivery tắt đóng dấu, 1 album bật.
-- Chủ dự án quyết định tắt nốt album đó.
-- ============================================================================
update public.albums
   set watermark_delivery = false
 where phase = 'delivery'
   and watermark_delivery = true;

-- Kiểm tra lại — cả hai cột phải sạch:
--
--     select phase, watermark_enabled, watermark_delivery, count(*)
--     from public.albums
--     group by 1, 2, 3
--     order by 1, 2, 3;
--
-- Từ giờ mọi lượt khách bấm tải đều 302 thẳng sang Google Drive → máy chủ tốn
-- 0 byte. Studio nào cần đóng dấu thì tự bật lại trong cài đặt album.


-- ============================================================================
-- GHI CHÚ: schema `old_public`
--
-- Lúc rà phát hiện có HAI bảng tên `albums`: `public.albums` (đang dùng) và
-- `old_public.albums` (bản sao lưu còn sót từ lần chuyển sang bản 2.0, xem
-- supabase/clone-from-old-project.sql). App chỉ đọc `public` nên vô hại.
--
-- Lưu ý khi viết truy vấn kiểm tra: lọc theo `table_schema`, nếu không
-- information_schema sẽ trả về cả hai và dễ đọc nhầm kết quả.
--
-- Khi chắc chắn không cần bản cũ nữa:  drop schema old_public cascade;
-- ============================================================================


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/rls_thanh_vien_hop_dong.sql — Vá quyền: thành viên studio lưu được hạng mục hợp đồng (chạy SAU studio_branches)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VÁ QUYỀN ĐỌC/GHI HẠNG MỤC HỢP ĐỒNG CHO THÀNH VIÊN STUDIO
--
-- TRIỆU CHỨNG
--   Quản lý chi nhánh tạo hợp đồng, chọn hạng mục, bấm lưu → hợp đồng có, hạng
--   mục KHÔNG có, tổng tiền 0đ. Chủ studio sửa hạng mục thì quản lý chi nhánh
--   vẫn thấy 0đ. Chủ studio thì mọi thứ bình thường.
--
-- NGUYÊN NHÂN
--   schema.sql khai policy cho các bảng con của hợp đồng HAI LẦN:
--
--     ~dòng 845  contract_items_owner_all …  using (c.owner_id = auth.uid())
--                → CHỈ chủ studio. Nhân viên, quản lý, quản lý chi nhánh đều
--                  không đọc và không ghi được.
--     ~dòng 1462 khối do $$ … $$ chạy lại policy đó với is_studio_member(c.owner_id)
--                → đúng: mọi thành viên của studio.
--
--   Bản đúng nằm SAU nên khi chạy trọn schema.sql thì nó thắng. Nhưng khối
--   do $$ … $$ đặt tất cả các bảng con trong MỘT lệnh: chỉ cần một bảng trong
--   danh sách chưa tồn tại (tính năng thêm sau) là cả khối văng lỗi và MỌI bảng
--   sau đó giữ nguyên bản chỉ-chủ-studio. Chạy schema.sql theo từng đoạn, hoặc
--   dừng giữa chừng vì một lỗi khác, cũng cho ra đúng hậu quả đó.
--
--   Hạng mục nằm ở bảng con, còn hợp đồng nằm ở bảng cha — nên hợp đồng thì
--   thấy mà tiền thì không. Đúng như triệu chứng.
--
-- CÁCH VÁ
--   Chạy lại policy cho TỪNG bảng, mỗi bảng một lệnh độc lập và bỏ qua bảng
--   chưa tồn tại. Một bảng thiếu không còn kéo theo những bảng khác.
--
-- AN TOÀN KHI CHẠY LẠI: chỉ thay policy, không đụng dữ liệu. Chạy bao nhiêu lần
-- cũng ra cùng một kết quả.
-- ============================================================================

-- Hàm kiểm tra thành viên (khai lại cho chắc — DB cũ có thể chưa có).
create or replace function public.is_studio_member(target uuid)
returns boolean language sql security definer stable set search_path = public as $$
  -- Chỉ tài khoản ĐANG HOẠT ĐỘNG (và chủ studio của nó cũng vậy) — bản đầy đủ,
  -- kèm lý do, ở migrations/phan_quyen_vai_tro_hop_dong.sql. Giữ các bản khai lại
  -- giống hệt nhau: chạy lại một file cũ không được làm mất kiểm tra is_active.
  select
    exists (
      select 1 from public.profiles me
      where me.id = auth.uid()
        and me.is_active
        and (
          target = me.id
          or (me.studio_owner_id = target
              and exists (select 1 from public.profiles o where o.id = target and o.is_active))
        )
    )
    or public.is_admin();
$$;

-- Bảng CHA: hợp đồng và báo giá.
do $$
declare t text;
begin
  foreach t in array array['studio_contracts', 'studio_quotes'] loop
    -- to_regclass trả NULL khi bảng chưa có ⇒ bỏ qua, không làm hỏng cả lượt.
    if to_regclass('public.' || t) is null then
      raise notice 'bỏ qua %: bảng chưa tồn tại', t;
      continue;
    end if;
    begin
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists %1$s_owner_all on public.%1$s', t);
      execute format(
        'create policy %1$s_owner_all on public.%1$s for all '
        'using (public.is_studio_member(owner_id)) '
        'with check (public.is_studio_member(owner_id))', t);
      raise notice 'đã vá %', t;
    exception when others then
      -- Một bảng hỏng KHÔNG được kéo theo các bảng còn lại — đó chính là lỗi
      -- của khối cũ trong schema.sql mà migration này sinh ra để sửa.
      raise notice 'lỗi khi vá %: %', t, sqlerrm;
    end;
  end loop;
end $$;

-- Bảng CON của hợp đồng: quyền lấy theo chủ của hợp đồng cha.
do $$
declare t text;
begin
  foreach t in array array[
    'contract_items', 'contract_crew', 'contract_edit_requests', 'contract_payments',
    'contract_payment_plan', 'contract_tasks', 'contract_equipment', 'contract_products',
    'contract_quote_options'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'bỏ qua %: bảng chưa tồn tại', t;
      continue;
    end if;
    begin
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists %1$s_owner_all on public.%1$s', t);
      execute format(
        'create policy %1$s_owner_all on public.%1$s for all '
        'using (exists (select 1 from public.studio_contracts c '
        '               where c.id = contract_id and public.is_studio_member(c.owner_id))) '
        'with check (exists (select 1 from public.studio_contracts c '
        '                    where c.id = contract_id and public.is_studio_member(c.owner_id)))', t);
      raise notice 'đã vá %', t;
    exception when others then
      raise notice 'lỗi khi vá %: %', t, sqlerrm;
    end;
  end loop;
end $$;

-- Hạng mục báo giá: quyền lấy theo chủ của báo giá cha.
do $$
begin
  if to_regclass('public.quote_items') is not null then
    alter table public.quote_items enable row level security;
    drop policy if exists quote_items_owner_all on public.quote_items;
    create policy quote_items_owner_all on public.quote_items for all
      using (exists (select 1 from public.studio_quotes q
                     where q.id = quote_id and public.is_studio_member(q.owner_id)))
      with check (exists (select 1 from public.studio_quotes q
                          where q.id = quote_id and public.is_studio_member(q.owner_id)));
  end if;
end $$;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- Câu này phải trả về is_studio_member cho MỌI bảng con. Chỗ nào còn
-- "auth.uid()" trần là chỗ chưa vá được.
--
--   select tablename, policyname, qual
--   from pg_policies
--   where schemaname = 'public'
--     and tablename in ('contract_items','contract_crew','contract_payments','studio_contracts')
--   order by tablename;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/automations.sql — Việc tự động theo trạng thái hợp đồng (chạy SAU album_selection_done)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VIỆC TỰ ĐỘNG THEO TRẠNG THÁI HỢP ĐỒNG
--
-- Mọi nhắc nhở trong app đang do NGƯỜI nhớ: ký rồi thì ai nhắc thu cọc, giao ảnh
-- rồi thì ai xin đánh giá, còn ba ngày tới buổi chụp thì ai gọi khách xác nhận.
--
-- HAI bảng, và bảng thứ hai mới là bảng quan trọng:
--
--   studio_automations      — studio bật/tắt từng luật, đổi số ngày và câu chữ.
--   studio_automation_log   — ĐÃ CHẠY những gì. Cron chạy MỖI NGÀY, nên không có
--                             bảng này thì một luật sẽ đẻ ra 30 việc giống nhau
--                             trong một tháng, hoặc gửi khách 30 tin Zalo y hệt.
--
-- CỐ Ý KHÔNG làm bảng luật tự do (điều kiện + hành động tuỳ ý). Tập "khi" và tập
-- "thì" đều ĐÓNG và khai trong code (src/lib/automations.ts, AUTOMATION_RULES);
-- bảng này chỉ giữ CẤU HÌNH cho tám luật đó. Studio cần tám việc đúng, bật/tắt
-- bằng công tắc — không cần một Zapier.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_contracts')
  then missing := missing || 'studio_contracts'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'contract_tasks')
  then missing := missing || 'contract_tasks'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_notifications')
  then missing := missing || 'studio_notifications'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

create index if not exists studio_automations_owner_idx on public.studio_automations (owner_id);

create index if not exists studio_automation_log_owner_idx
  on public.studio_automation_log (owner_id, fired_at desc);

create index if not exists studio_automation_log_contract_idx
  on public.studio_automation_log (contract_id);

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select rule, enabled, offset_days from public.studio_automations order by rule;
-- select rule, count(*) from public.studio_automation_log group by rule;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_timesheet.sql — Chấm công thợ & khoảng rảnh (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHẤM CÔNG & KHOẢNG RẢNH CỦA THỢ
--
-- App đã có PHÂN CÔNG (contract_crew, crew_shift_plan) nhưng không ghi THỰC TẾ:
-- thợ có đi không, đến lúc mấy giờ, xong lúc mấy giờ. Nên màn Đối soát tiền công
-- vẫn phải nhập tay từng dòng và không đối chiếu được với bất cứ gì.
--
-- Thợ KHÔNG có tài khoản đăng nhập (xem studio_crew: khoá theo số điện thoại),
-- nên hai bảng dưới đây cũng khoá theo SĐT — giống crew_unavailable đã làm. Thợ
-- bấm từ cổng thợ công khai /crew; studio nhập bù được từ khu quản lý.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_crew')
  then missing := missing || 'studio_crew'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_contracts')
  then missing := missing || 'studio_contracts'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

-- ── Đơn giá giờ của thợ ─────────────────────────────────────────────────────
-- 0 = chưa khai. Lúc đó màn Đối soát KHÔNG đề xuất tiền công (xem `suggestPay`
-- trong src/lib/timesheet.ts): đề xuất 0₫ rồi có người bấm áp dụng sẽ xoá mất
-- số studio đã nhập tay.
alter table public.studio_crew add column if not exists hourly_rate integer not null default 0;

create index if not exists crew_timesheet_owner_idx  on public.crew_timesheet (owner_id, work_date desc);

create index if not exists crew_timesheet_phone_idx  on public.crew_timesheet (phone, work_date desc);

create index if not exists crew_timesheet_contract_idx on public.crew_timesheet (contract_id);

-- Mỗi thợ chỉ được có MỘT dòng đang mở tại một thời điểm. Không có hàng rào này
-- thì thợ bấm "đã đến" hai lần (mạng chậm, bấm lại) sẽ đẻ ra hai dòng mở và giờ
-- làm bị tính đôi.
create unique index if not exists crew_timesheet_one_open_idx
  on public.crew_timesheet (phone)
  where ended_at is null;

create index if not exists crew_available_phone_idx on public.crew_available (phone, date);

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select phone, work_date, started_at, ended_at from public.crew_timesheet
-- order by work_date desc limit 20;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vendors.sql — Nhà cung cấp & đơn đặt ngoài
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- NHÀ CUNG CẤP & ĐƠN ĐẶT NGOÀI
--
-- Album in, makeup thuê ngoài, xe hoa, địa điểm — tất cả đang chỉ là MỘT DÒNG
-- CHI trong studio_expenses. Nên không ai trả lời được câu hỏi hằng ngày của
-- studio: "đơn album của khách A đã in xong chưa?".
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_contracts')
  then missing := missing || 'studio_contracts'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_expenses')
  then missing := missing || 'studio_expenses'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

create index if not exists studio_vendors_owner_idx on public.studio_vendors (owner_id, active);

create index if not exists vendor_orders_owner_idx    on public.vendor_orders (owner_id, status, due_date);

create index if not exists vendor_orders_contract_idx on public.vendor_orders (contract_id);

-- ── Nối sang sổ chi, KHÔNG đếm tiền hai lần ─────────────────────────────────
-- Mỗi đơn sinh ĐÚNG MỘT dòng studio_expenses mang vendor_order_id của nó. Mọi
-- lần sửa đơn CẬP NHẬT chính dòng đó (upsert theo cột unique bên dưới) chứ
-- không thêm dòng mới — nếu không, sửa giá đơn ba lần là ba dòng chi và báo cáo
-- lợi nhuận sai gấp ba.
alter table public.studio_expenses
  add column if not exists vendor_order_id uuid references public.vendor_orders (id) on delete cascade;

-- UNIQUE (chứ không chỉ index tra nhanh): đây là hàng rào thật chặn dòng chi
-- trùng, kể cả khi hai tab cùng bấm lưu một đơn.
create unique index if not exists studio_expenses_vendor_order_uidx
  on public.studio_expenses (vendor_order_id)
  where vendor_order_id is not null;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select v.name, o.title, o.status, o.due_date, o.amount
-- from public.vendor_orders o left join public.studio_vendors v on v.id = o.vendor_id
-- order by o.due_date;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/accounting.sql — Phiếu thu có số & khoá sổ kế toán
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- HOÁ ĐƠN & XUẤT KẾ TOÁN
--
-- Studio có doanh thu thật cần hai thứ app chưa có:
--   1. PHIẾU THU đưa khách cho mỗi lần nhận tiền — cần một SỐ PHIẾU bền, đánh
--      theo năm, không trùng.
--   2. KHOÁ SỔ: báo cáo tháng trước đã gửi kế toán, rồi ai đó sửa một hợp đồng
--      cũ và con số tháng trước đổi mà không ai biết. Mốc khoá sổ biến "đừng sửa
--      số cũ" từ lời dặn miệng thành hàng rào.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'contract_payments')
  then
    raise exception
      'Thiếu bảng nền: contract_payments. Hãy chạy supabase/setup-all.sql trước.';
  end if;
end $$;

-- ── Số phiếu thu ────────────────────────────────────────────────────────────
-- Đánh theo NĂM ('PT-2026-0007'), nếp sổ sách Việt Nam, và giữ số ngắn sau
-- mười năm. Định dạng do src/lib/accounting.ts (receiptNo) lo; ở đây chỉ lưu.
--
-- null = chưa in phiếu cho lần thu này. Số chỉ được cấp KHI IN, không cấp sẵn
-- cho mọi lần thu: studio ghi nhận một khoản rồi sửa/xoá là chuyện thường, mà
-- một dãy số phiếu thủng lỗ chỗ thì kế toán không giải thích được.
alter table public.contract_payments add column if not exists receipt_no  text;

alter table public.contract_payments add column if not exists receipt_at  timestamptz;

-- Số phiếu không được trùng TRONG MỘT studio. Ràng buộc phải qua hợp đồng vì
-- contract_payments không có owner_id — nên dùng bảng đếm riêng bên dưới thay vì
-- một unique index không biểu diễn được.
create index if not exists contract_payments_receipt_idx
  on public.contract_payments (receipt_no)
  where receipt_no is not null;

/**
 * Cấp số phiếu thu kế tiếp cho một studio trong một năm.
 *
 * `insert ... on conflict do update` là một câu lệnh nguyên tử: hai người cùng
 * bấm in một lúc thì Postgres tuần tự hoá chúng và mỗi người nhận một số khác
 * nhau. Đọc-rồi-ghi ở tầng ứng dụng KHÔNG làm được điều đó.
 */
/*
 * Người gọi phải là chủ / nhân viên của studio `p_owner` (is_studio_member —
 * nhân viên in phiếu với p_owner = id chủ studio), hoặc service-role. Không có
 * chốt này thì bất kỳ tài khoản nào cũng đẩy được bộ đếm của studio khác.
 * Cùng định nghĩa với migrations/bao_mat_quyen_rpc_storage.sql — sửa thì sửa cả hai.
 */
create or replace function public.next_receipt_no(p_owner uuid, p_year integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_studio_member(p_owner) then
    raise exception 'không có quyền cấp số phiếu cho studio này' using errcode = '42501';
  end if;
  insert into public.studio_receipt_seq (owner_id, year, last_no)
  values (p_owner, p_year, 1)
  on conflict (owner_id, year)
  do update set last_no = public.studio_receipt_seq.last_no + 1
  returning last_no into v_no;
  return v_no;
end;
$$;

-- ── Khoá sổ ─────────────────────────────────────────────────────────────────
-- Ngày CUỐI CÙNG đã chốt. Mọi bút toán có ngày ≤ mốc này là bất biến (luật ở
-- src/lib/accounting.ts, isLocked). null = chưa khoá kỳ nào.
alter table public.profiles add column if not exists books_closed_until date;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select owner_id, year, last_no from public.studio_receipt_seq;
-- select receipt_no, receipt_at, amount from public.contract_payments
--   where receipt_no is not null order by receipt_at desc limit 10;

-- ── HÀNG RÀO KHOÁ SỔ (trigger) ──────────────────────────────────────────────
--
-- Mốc `books_closed_until` ở trên mới chỉ là một CON SỐ. Không có phần dưới đây
-- thì nó chỉ là lời dặn miệng có màu: giao diện nhắc, còn ai bấm sửa vẫn sửa
-- được, và đúng cái tình huống cần chặn (sửa một hợp đồng cũ làm đổi số của kỳ
-- đã gửi kế toán) vẫn xảy ra y như trước.
--
-- Chặn ở DB chứ không ở giao diện: RLS cho phép studio ghi thẳng vào hai bảng
-- này bằng anon key, nên một kiểm tra ở React không phải hàng rào.
--
-- CHỈ chặn thay đổi ĐỘNG TỚI TIỀN. Đóng dấu số phiếu thu (`receipt_no`), đính
-- ảnh chuyển khoản, sửa ghi chú… đều không làm đổi con số nào của kỳ, mà lại là
-- việc studio hay làm trên phiếu cũ — chặn cả những thứ đó thì studio sẽ đi mở
-- khoá sổ để in một tờ phiếu, và cái khoá thành vô nghĩa.

create or replace function public.guard_books_closed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_closed  date;
  v_old_day date;
  v_new_day date;
  v_money_changed boolean := true;
begin
  -- Chủ sở hữu + ngày của bút toán, tuỳ bảng.
  if tg_table_name = 'studio_expenses' then
    v_owner   := coalesce(new.owner_id, old.owner_id);
    v_old_day := (case when tg_op <> 'INSERT' then old.spent_at end);
    v_new_day := (case when tg_op <> 'DELETE' then new.spent_at end);
    if tg_op = 'UPDATE' then
      v_money_changed := (new.amount is distinct from old.amount)
                      or (new.spent_at is distinct from old.spent_at)
                      or (new.category is distinct from old.category)
                      or (new.contract_id is distinct from old.contract_id);
    end if;
  else -- contract_payments
    select c.owner_id into v_owner
    from public.studio_contracts c
    where c.id = coalesce(new.contract_id, old.contract_id);
    v_old_day := (case when tg_op <> 'INSERT' then old.paid_at::date end);
    v_new_day := (case when tg_op <> 'DELETE' then new.paid_at::date end);
    if tg_op = 'UPDATE' then
      v_money_changed := (new.amount is distinct from old.amount)
                      or (new.paid_at is distinct from old.paid_at)
                      or (new.kind is distinct from old.kind)
                      or (new.contract_id is distinct from old.contract_id);
    end if;
  end if;

  if v_owner is null then
    return coalesce(new, old);
  end if;

  select p.books_closed_until into v_closed from public.profiles p where p.id = v_owner;
  if v_closed is null or not v_money_changed then
    return coalesce(new, old);
  end if;

  -- Xét CẢ hai mốc ngày: dời một bút toán RA KHỎI kỳ đã khoá cũng là làm đổi số
  -- của kỳ đó, y như sửa tại chỗ.
  if (v_old_day is not null and v_old_day <= v_closed)
     or (v_new_day is not null and v_new_day <= v_closed) then
    raise exception
      'Sổ đã khoá tới %. Bút toán trong kỳ đã chốt không sửa/xoá/thêm được. Mở khoá kỳ ở màn Thu chi & công nợ nếu thật sự cần.',
      to_char(v_closed, 'DD/MM/YYYY')
      using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end $$;

drop trigger if exists guard_books_closed_expenses on public.studio_expenses;

create trigger guard_books_closed_expenses
  before insert or update or delete on public.studio_expenses
  for each row execute function public.guard_books_closed();

drop trigger if exists guard_books_closed_payments on public.contract_payments;

create trigger guard_books_closed_payments
  before insert or update or delete on public.contract_payments
  for each row execute function public.guard_books_closed();

-- ── Kiểm tra hàng rào sau khi chạy ──────────────────────────────────────────
-- update public.profiles set books_closed_until = current_date where id = auth.uid();
-- insert into public.studio_expenses (owner_id, title, amount, spent_at)
--   values (auth.uid(), 'thử', 1000, current_date - 1);   -- PHẢI báo lỗi
-- update public.profiles set books_closed_until = null where id = auth.uid();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/weather.sql — Toạ độ điểm chụp cho dự báo thời tiết (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- THỜI TIẾT & ĐƯỜNG ĐI CHO BUỔI CHỤP NGOẠI CẢNH
--
-- Rủi ro lớn nhất của studio ngoại cảnh là mưa, mà app chưa nói gì về nó dù đã
-- lưu ngày giờ (studio_appointments) và địa điểm (dạng chữ) của từng buổi.
--
-- Để tra dự báo cần TOẠ ĐỘ. Hiện toạ độ chỉ nằm rải rác trong
-- studio_contracts.intake (jsonb do khách điền qua LocationPicker) — không đọc
-- được nhanh, và không có gì cho những buổi studio tự tạo. Migration này thêm
-- hai cột toạ độ vào đúng nơi cần, cộng MỘT vị trí studio làm điểm xuất phát để
-- ước lượng đường đi.
--
-- Không thêm bảng nào. Chạy 1 lần trong Supabase SQL Editor; an toàn khi chạy lại.
-- ============================================================================

-- ── Kiểm tra điều kiện ──────────────────────────────────────────────────────
-- Cùng cách làm với các migration khác: thiếu bảng nền thì nói rõ phải làm gì,
-- thay vì để Postgres trả về 42P01 trần trụi.
do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_appointments')
  then missing := missing || 'studio_appointments'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_contracts')
  then missing := missing || 'studio_contracts'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

-- ── Toạ độ điểm chụp ────────────────────────────────────────────────────────
-- Kiểu double precision (không phải numeric): đây là toạ độ để tra dự báo và
-- ước lượng đường đi, độ chính xác dấu phẩy động là quá đủ, và nhẹ hơn.
--
-- null = chưa biết. Lúc đó lớp đọc dự báo tự thử hai đường khác: đọc toạ độ nằm
-- sẵn trong chuỗi địa điểm (link Google Maps studio dán vào), rồi mới tra tên
-- địa danh — xem `coordsInText` / `placeQuery` trong src/lib/weather.ts.
alter table public.studio_appointments add column if not exists lat double precision;

alter table public.studio_appointments add column if not exists lng double precision;

alter table public.studio_contracts add column if not exists lat double precision;

alter table public.studio_contracts add column if not exists lng double precision;

-- ── Vị trí studio (điểm xuất phát) ──────────────────────────────────────────
-- Một studio một địa chỉ: dùng làm điểm bắt đầu để ước lượng thời gian di
-- chuyển tới điểm chụp. Studio nhiều chi nhánh thì đây là cơ sở chính; ước
-- lượng đường đi vốn chỉ để xếp lịch trong ngày nên không cần chính xác hơn.
alter table public.profiles add column if not exists studio_lat double precision;

alter table public.profiles add column if not exists studio_lng double precision;

alter table public.profiles add column if not exists studio_address text;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select column_name from information_schema.columns
-- where table_schema = 'public' and table_name = 'studio_appointments'
--   and column_name in ('lat', 'lng');


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_people.sql — Gom ảnh theo từng người trong album (chạy SAU schema.sql — cần albums + photos)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- NGƯỜI TRONG ALBUM (gom ảnh theo từng người)
--
-- Studio quét MỘT LẦN trên máy mình: mạng nhận dạng 128 chiều chạy trong trình
-- duyệt, gom khuôn mặt thành từng người, studio đặt tên ("Cô dâu", "Mẹ chú rể")
-- rồi lưu kết quả xuống đây. Khách chỉ ĐỌC hai bảng này.
--
-- Vì sao phải có bảng, thay vì để trình duyệt khách tự gom:
--   mô hình nặng 26 MB. Bắt mỗi điện thoại trong nhà tải 26 MB qua 3G rồi chạy
--   nhận dạng trên từng ảnh là đánh đổi tệ — trong khi studio chỉ phải làm một
--   lần. Lưu xuống DB thì khách tải THÊM 0 byte mô hình: chỉ vài KB JSON.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'albums')
  then missing := missing || 'albums'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'photos')
  then missing := missing || 'photos'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

create index if not exists album_people_album_idx on public.album_people (album_id, position);

/*
 * Khung của chính khuôn mặt đại diện: [x, y, rộng, cao], chuẩn hoá 0…1 theo
 * cạnh ảnh.
 *
 * Đây là thứ cho phép KHÁCH tìm ảnh theo khuôn mặt mà KHÔNG tải mô hình nào:
 * có khung thì cắt ra ảnh mặt bằng CSS ngay trên thumbnail album đã có sẵn.
 * Không có nó, ảnh thẻ đành lấy cả tấm — mà một tấm ảnh cưới thì có hai ba
 * người, nên khách không chỉ được vào mặt mình.
 *
 * Thêm bằng ALTER (không sửa CREATE TABLE ở trên) để những project đã chạy
 * migration này rồi chỉ cần chạy lại là có cột mới.
 */
alter table public.album_people
  add column if not exists cover_box real[];

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.album_people'::regclass and conname = 'album_people_cover_box_len'
  ) then
    alter table public.album_people
      add constraint album_people_cover_box_len
      check (cover_box is null or array_length(cover_box, 1) = 4);
  end if;
end $$;

-- Hai người cùng tên trong một album là lỗi nhập, không phải dữ liệu. Cũng chặn
-- luôn cú lưu lặp khi studio bấm hai lần. Tên rỗng thì không tính (nhiều cụm
-- chưa đặt tên là chuyện thường).
create unique index if not exists album_people_name_uk
  on public.album_people (album_id, lower(name)) where name <> '';

create index if not exists album_photo_people_album_idx on public.album_photo_people (album_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_faces.sql — Kho khuôn mặt đã quét — để lượt quét tự động chạy tiếp được (chạy SAU album_people)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KHO KHUÔN MẶT ĐÃ QUÉT
--
-- Studio KHÔNG phải mở hay bấm gì: MÁY CHỦ tự quét (cron /api/cron/face-scan),
-- khách mở link là tìm được theo khuôn mặt ngay. Bảng này là thứ làm cho việc
-- "tự động" đó chịu được đời thực:
--
--  • HẾT GIỜ GIỮA CHỪNG. Một lượt serverless có trần 300 giây, mà album 800 ảnh
--    tốn ~10 phút CPU. Không lưu lại từng mẻ thì mỗi lượt cron lại quét từ đầu,
--    và sẽ không bao giờ xong.
--  • GOM LẠI. Gom lại chỉ là phép tính trên vector đã có — không phải quét lại
--    cả nghìn ảnh.
--  • THÊM ẢNH SAU. Studio bổ sung ảnh thì chỉ quét phần mới.
--
-- Chỗ chiếm: mỗi khuôn mặt ~600 byte (128 số float4 + khung + khoá). Album 800
-- ảnh, trung bình 1,5 mặt/ảnh → ~700 KB. Đổi lấy ba điều trên thì đáng.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'albums')
  then missing := missing || 'albums'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'photos')
  then missing := missing || 'photos'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

/*
 * Dấu "ảnh này đã quét rồi".
 *
 * Phải có RIÊNG, không suy ra từ album_faces được: ảnh KHÔNG CÓ khuôn mặt nào
 * (ảnh cổng hoa, ảnh bàn tiệc) sẽ không sinh hàng nào cả, nên nếu lấy "có hàng
 * trong album_faces" làm dấu thì những tấm đó bị quét lại mãi mãi — và lượt quét
 * không bao giờ kết thúc.
 */
alter table public.photos
  add column if not exists faces_scanned_at timestamptz;

create index if not exists photos_faces_pending_idx
  on public.photos (album_id) where faces_scanned_at is null;

/*
 * Dấu "album này đã gom nhóm rồi", và cũng là HÀNG ĐỢI GOM NHÓM.
 *
 * Bộ quét đặt lại về null mỗi khi ghi thêm khuôn mặt mới; lượt gom đặt lại
 * thành now(). Nhờ vậy câu hỏi "album nào cần gom lại?" chỉ là một truy vấn có
 * chỉ mục, thay vì phải đếm khuôn mặt của từng album mỗi 5 phút.
 *
 * Không có nó thì có một lỗ thật: lượt cron quét xong tấm cuối rồi HẾT GIỜ đúng
 * trước bước gom — lượt sau thấy không còn gì để quét nên bỏ qua album, và album
 * đó nằm mãi ở trạng thái "đã quét, chưa có người nào".
 */
alter table public.albums
  add column if not exists faces_clustered_at timestamptz;

create index if not exists albums_faces_pending_idx
  on public.albums (id) where faces_clustered_at is null;

create index if not exists album_faces_album_idx on public.album_faces (album_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/don_khuon_mat_album_cu.sql — Mốc dọn vector khuôn mặt của album đã giao khách lâu (chạy SAU album_faces)
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- Dọn vector khuôn mặt của album đã giao khách lâu (chạy SAU album_faces)
--
-- album_faces là bảng nặng nhất database (~57% dung lượng): mỗi khuôn mặt một
-- vector 128 số. Nó chỉ cần cho bước GOM (dựng danh sách người của album). Tìm
-- theo khuôn mặt của khách chỉ dùng album_people (vector đại diện của mỗi
-- người) + album_photo_people — hai bảng nhỏ, KHÔNG bị xoá.
--
-- Cron /api/cron/cleanup-faces xoá album_faces của album đã giao khách quá 15
-- ngày (đã quét + gom xong) rồi đặt mốc faces_pruned_at. Có mốc này thì bước
-- gom KHÔNG BAO GIỜ chạy lại trên album đó: gom trên một album đã mất vector sẽ
-- xoá sạch danh sách người mà khách đang dùng để tìm ảnh.
-- ══════════════════════════════════════════════════════════════════════════

alter table public.albums
  add column if not exists faces_pruned_at timestamptz;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/kho_khuon_mat.sql — Kho khuôn mặt dạng file trong Storage (bucket face-kho, chỉ service-role)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KHO KHUÔN MẶT DẠNG FILE (Storage) — đợt 1 của việc dời album_faces ra khỏi DB
--
-- Vì sao: album_faces (mỗi khuôn mặt một dòng, vector 128 số) đẩy database tới
-- sát trần 500 MB của gói Free, trong khi Storage gần như trống (trần 1 GB).
-- Mỗi lượt quét giờ ghi thêm một "mảnh" nhị phân vào bucket này (định dạng ở
-- src/lib/face-kho.ts); khách tự quét trên máy mình cũng góp mảnh vào đây.
--
-- Bucket RIÊNG TƯ, không policy nào: chỉ service-role (máy chủ) đọc/ghi. Khách
-- không bao giờ tải file — so khớp chạy ở máy chủ, chỉ trả danh sách ảnh.
-- Trần 4 MB một file: mảnh thường vài chục KB, bản gộp của album 3.000 ảnh
-- khoảng 2–3 MB.
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('face-kho', 'face-kho', false, 4194304, array['application/octet-stream'])
on conflict (id) do update
  set public = false,
      file_size_limit = 4194304,
      allowed_mime_types = array['application/octet-stream'];

-- ── Đợt 3: mốc "album đã chuyển hết album_faces sang kho file" ────────────────
-- Cron cleanup-faces chép album_faces của từng album sang kho, KIỂM LẠI kho đủ
-- rồi mới xoá các dòng của album đó và đặt mốc này. Album có mốc thì bỏ qua.
alter table public.albums
  add column if not exists faces_kho_at timestamptz;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/phien_ban_du_lieu_desktop.sql — Số phiên bản dữ liệu mỗi studio cho mstudo desktop: trả 304 không đọc bảng nào (chạy SAU contract_edit_requests, quote_items)
-- ══════════════════════════════════════════════════════════════════════════

-- Tham số trigger: cách tìm chủ studio của dòng vừa đổi.
--   'owner'    → cột owner_id của chính dòng đó
--   'contract' → owner_id của studio_contracts theo cột contract_id
--   'quote'    → owner_id của studio_quotes theo cột quote_id
create or replace function public.bump_studio_data_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  o uuid;
begin
  if tg_argv[0] = 'owner' then
    o := (r ->> 'owner_id')::uuid;
  elsif tg_argv[0] = 'contract' then
    select c.owner_id into o from public.studio_contracts c where c.id = (r ->> 'contract_id')::uuid;
  elsif tg_argv[0] = 'quote' then
    select q.owner_id into o from public.studio_quotes q where q.id = (r ->> 'quote_id')::uuid;
  end if;
  -- Dòng con bị xoá dây chuyền sau khi hợp đồng cha đã đi: không tra được chủ —
  -- chính lượt xoá hợp đồng cha đã tăng số rồi.
  if o is not null then
    insert into public.studio_data_version as v (owner_id, version, changed_at)
    values (o, 1, now())
    on conflict (owner_id) do update set version = v.version + 1, changed_at = now();
  end if;
  return null;
end;
$$;

do $$
declare
  t text;
  owner_tables text[] := array[
    'studio_contracts', 'studio_quotes', 'studio_expenses', 'studio_bookings', 'studio_events',
    'studio_crew', 'studio_packages', 'studio_pricelist', 'studio_equipment', 'studio_services'
  ];
  contract_tables text[] := array[
    'contract_items', 'contract_crew', 'contract_payments', 'contract_payment_plan', 'contract_products',
    'contract_quote_options', 'contract_tasks', 'contract_edit_requests'
  ];
begin
  foreach t in array owner_tables loop
    execute format('drop trigger if exists %I on public.%I', 'tg_data_version', t);
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.bump_studio_data_version(%L)',
      'tg_data_version', t, 'owner');
  end loop;
  foreach t in array contract_tables loop
    execute format('drop trigger if exists %I on public.%I', 'tg_data_version', t);
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.bump_studio_data_version(%L)',
      'tg_data_version', t, 'contract');
  end loop;
end $$;

drop trigger if exists tg_data_version on public.quote_items;

create trigger tg_data_version after insert or update or delete on public.quote_items
  for each row execute function public.bump_studio_data_version('quote');

-- albums: desktop chỉ đọc 4 cột. Cột khác của album đổi liên tục (đếm ảnh,
-- mốc quét khuôn mặt…) — tăng số theo chúng thì desktop tải lại suốt ngày.
drop trigger if exists tg_data_version on public.albums;

create trigger tg_data_version after insert or delete or update of phase, status, is_gallery, owner_id on public.albums
  for each row execute function public.bump_studio_data_version('owner');


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_item_description.sql — Mô tả chi tiết cho từng hạng mục hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Mô tả cho từng hạng mục hợp đồng
--
-- Một hạng mục trước giờ chỉ có TÊN, số lượng và đơn giá. Tên thì phải ngắn để
-- bảng in không vỡ dòng, nên studio hay phải nhét cả phạm vi công việc vào đó:
--
--     "Chụp phóng sự cả ngày (2 thợ, 8h, 300 ảnh sửa màu, giao trong 20 ngày)"
--
-- Đọc trên bản in thì rối, mà khách vẫn hay hỏi lại "gói này gồm những gì".
-- Thêm một ô mô tả tự do cho mỗi hạng mục: tên giữ ngắn, chi tiết xuống dòng
-- dưới, in nhỏ hơn và nhạt hơn ở cả bản in lẫn cổng khách.
--
-- Để NULL / để trống là không hiện gì — mọi hợp đồng cũ giữ nguyên như trước.
-- ============================================================================

alter table public.contract_items
  add column if not exists description text;

comment on column public.contract_items.description is
  'Mô tả chi tiết hạng mục (phạm vi công việc, số lượng ảnh, thời gian giao…). Để trống thì không hiện.';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_internal_note.sql — Ghi chú nội bộ cho hợp đồng (khách không thấy)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Ghi chú NỘI BỘ cho hợp đồng
--
-- Hợp đồng trước giờ chỉ có `note` (điều khoản in ra) và `brief_note` (yêu cầu
-- của khách — hiện trong cổng khách, khách còn sửa được). Studio không có chỗ
-- nào ghi những điều chỉ người trong studio nên biết: "khách khó tính về giờ",
-- "bạn của chủ, đã bớt 1tr", "nhớ mang thêm đèn"… nên hay ghi nhầm vào Brief
-- và khách đọc được.
--
-- Cột này KHÔNG được đưa vào bất kỳ API công khai nào (/api/c, /api/form,
-- /api/book…): các route đó chọn cột tường minh, đừng đổi sang select("*").
--
-- Để NULL là không có gì — mọi hợp đồng cũ giữ nguyên.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists internal_note text;

comment on column public.studio_contracts.internal_note is
  'Ghi chú nội bộ của studio về hợp đồng — KHÁCH KHÔNG THẤY. Không đưa vào API cổng khách.';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_post_production.sql — Trạng thái hợp đồng "Đang hậu kỳ" (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Hợp đồng: thêm trạng thái 'post_production' ("Đang hậu kỳ")
--
-- Chen vào giữa 'in_progress' và 'completed'. Vòng đời sau bản này:
--
--   draft → sent → approved → in_progress → post_production → completed
--                                    │                            ▲
--                                    └──── cancelled ─────────────┘
--
-- Ai chuyển: autoAdvanceToPostProduction() trong src/lib/contract-status.ts,
-- chạy trong cron hằng ngày (/api/cron/reminders) và mỗi lần studio mở danh
-- sách hợp đồng. Điều kiện: đã QUA ngày chụp CUỐI CÙNG — max(event_date, mọi
-- mốc studio_events). Lấy ngày muộn nhất chứ không phải sớm nhất, vì đám cưới
-- thường nhiều buổi; lấy sớm nhất thì hợp đồng nhảy sang hậu kỳ trong khi vẫn
-- còn buổi chưa chụp.
--
-- KHÔNG đổi dữ liệu cũ: hợp đồng đang 'in_progress' mà đã qua ngày chụp sẽ tự
-- sang 'post_production' ở lần cron chạy kế tiếp, không cần UPDATE ở đây.
--
-- Chạy được nhiều lần.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.studio_contracts
  drop constraint if exists studio_contracts_status_check;

alter table public.studio_contracts
  add constraint studio_contracts_status_check
  check (status in ('draft', 'sent', 'approved', 'in_progress',
                    'post_production', 'completed', 'cancelled'));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_role_makeup.sql — Vai trò nhân sự Trang điểm / Làm tóc (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Nhân sự hợp đồng: thêm vai trò 'makeup' (Trang điểm) và 'hair' (Làm tóc)
--
-- Vì sao: hợp đồng nhóm "Makeup & thuê đồ" không có lấy MỘT vai trò nào đúng
-- nghề — danh sách chỉ có Photographer / Cameraman / Sửa ảnh / Trợ lý / Khác.
-- Studio phải chọn "Khác" cho thợ trang điểm, rồi bảng lương, cổng thợ và tin
-- nhắn Zalo gửi thợ đều hiện "Khác".
--
-- Ô chọn vai trò trong hợp đồng giờ lọc theo nhóm (CREW_ROLES_BY_KIND trong
-- src/lib/contract-kind.ts): hợp đồng chụp không hiện "Trang điểm", hợp đồng
-- makeup không hiện "Cameraman", trọn gói hiện tất cả.
--
-- Bảng studio_crew (danh sách thợ) KHÔNG cần sửa: cột role ở đó là chữ tự do,
-- không có ràng buộc.
--
-- KHÔNG đổi dữ liệu cũ. Chạy được nhiều lần.
-- ─────────────────────────────────────────────────────────────────────────

-- Đã chạy vai_tro_tho_tu_dat.sql (studio tự đặt vai trò) thì ràng buộc này đã
-- bị bỏ CÓ CHỦ Ý — tạo lại sẽ vấp ngay dòng nào đang mang vai trò tự đặt và làm
-- hỏng cả lượt chạy setup-all / cap-nhat. Nên chỉ tạo khi bảng đó chưa có.
alter table public.contract_crew
  drop constraint if exists contract_crew_role_check;

do $$
begin
  if to_regclass('public.studio_crew_roles') is null then
    alter table public.contract_crew
      add constraint contract_crew_role_check
      check (role in ('photographer', 'cameraman', 'makeup', 'hair',
                      'assistant', 'editor', 'other'));
  end if;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bank_auto_reconcile.sql — Tự xác nhận chuyển khoản qua SePay: mã đợt, khoá webhook, sổ giao dịch (chạy SAU referral_deposit)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- TỰ XÁC NHẬN CHUYỂN KHOẢN QUA SEPAY
--
-- Trước đây tiền đã vào tài khoản studio nhưng app vẫn nằm im cho tới khi có
-- người mở app ngân hàng, dò sao kê rồi bấm "Đã thu". SePay (gói miễn phí được)
-- đọc biến động số dư rồi bắn webhook về /api/bank/sepay. Nếu nội dung chuyển
-- khoản có MÃ ĐỢT thì app tự ghi lần thu, đóng dấu đợt đã thu, báo studio và
-- nhắn Zalo xác nhận cọc cho khách.
--
--  1) contract_payment_plan.pay_code: mỗi đợt có một mã ngắn riêng (MS + 8 ký
--     tự), in vào nội dung VietQR. Mã hợp đồng không dùng được vì nó có thể trống
--     và có dấu gạch ngang, mà nhiều ngân hàng lại xoá dấu gạch trên sao kê.
--  2) studio_bank_hooks: khoá bí mật của từng studio. SePay gửi khoá này trong
--     header "Authorization: Apikey …", nhờ đó biết tiền vào của studio nào.
--  3) studio_bank_transactions: mọi giao dịch SePay báo về, đã khớp hay chưa.
--     Unique theo mã giao dịch nên SePay gửi lại cũng không bị ghi thu hai lần.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'contract_payment_plan')
  then missing := missing || 'contract_payment_plan'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_bookings')
  then missing := missing || 'studio_bookings'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

-- ── 1) Mã đợt thanh toán ────────────────────────────────────────────────────
-- Bảng chữ trùng với src/lib/bank-reconcile.ts (PAY_CODE_ALPHABET): bỏ 0/O,
-- 1/I/L vì khách có lúc phải gõ tay mã này vào app ngân hàng.
create or replace function public.gen_pay_code()
returns text
language plpgsql
volatile
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  out text := 'MS';
  i integer;
begin
  for i in 1..8 loop
    out := out || substr(alphabet, 1 + floor(random() * length(alphabet))::integer, 1);
  end loop;
  return out;
end $$;

alter table public.contract_payment_plan add column if not exists pay_code text;

-- Đợt đã có từ trước cũng phải có mã, nếu không các QR đang gửi cho khách vẫn
-- là loại chỉ đối soát bằng tay được.
update public.contract_payment_plan set pay_code = public.gen_pay_code() where pay_code is null;

alter table public.contract_payment_plan alter column pay_code set default public.gen_pay_code();

create unique index if not exists contract_payment_plan_pay_code_idx
  on public.contract_payment_plan (pay_code) where pay_code is not null;

create unique index if not exists studio_bank_hooks_secret_idx on public.studio_bank_hooks (secret);

create index if not exists studio_bank_transactions_owner_idx
  on public.studio_bank_transactions (owner_id, created_at desc);

-- Ghi (webhook, gán tay, bỏ qua) đều đi qua API bằng service-role: gán một giao
-- dịch vào đợt là ghi TIỀN, không để client tự sửa trạng thái.

-- ── 4) Gỡ khoản thu → giao dịch về lại hàng chờ ─────────────────────────────
-- Studio gỡ dấu "Đã thu" hoặc xoá đợt ở màn hợp đồng, tức là xoá dòng
-- contract_payments mà webhook đã ghi. Tiền thì vẫn nằm trong tài khoản, nên
-- giao dịch phải quay về "chưa rõ của ai" để gán lại hoặc bỏ qua. Nếu không nó
-- cứ hiện "Đã tự ghi thu" mà sổ thu không có đồng nào.
--
-- BEFORE DELETE chứ không AFTER: khoá ngoại payment_id `on delete set null` chạy
-- trong lúc xoá, nên tới AFTER thì không còn dòng nào trỏ về khoản thu này để tìm.
-- security definer vì người xoá (client của studio) không có quyền UPDATE bảng
-- giao dịch; trigger chỉ đụng đúng các dòng trỏ vào khoản thu đang bị xoá.
create or replace function public.bank_txn_release_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.studio_bank_transactions
     set status = 'unmatched', note = 'unlinked', payment_id = null, plan_id = null, contract_id = null
   where payment_id = old.id;
  return old;
end $$;

drop trigger if exists bank_txn_release_payment on public.contract_payments;

create trigger bank_txn_release_payment
  before delete on public.contract_payments
  for each row execute function public.bank_txn_release_payment();

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_cancel_reschedule.sql — Huỷ hợp đồng (hoàn / giữ cọc, chính sách huỷ) + lịch sử dời lịch
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- HUỶ HỢP ĐỒNG (HOÀN / GIỮ CỌC) + DỜI LỊCH HỢP ĐỒNG
--
-- Khách huỷ cưới, dời ngày là chuyện hằng tuần của studio ảnh cưới. Trước đây
-- app chỉ có trạng thái "Đã huỷ" mà KHÔNG có chỗ ghi tiền trả lại khách, nên
-- hoàn 50% cọc thì báo cáo vẫn đếm đủ 100% doanh thu. Dời ngày thì chỉ sửa ô
-- ngày, không ai biết ngày cũ là gì, lịch thợ và hạn thu không đổi theo.
--
--  1) contract_payments.kind thêm 'refund': một lần thu mang số ÂM. Mọi chỗ
--     cộng tiền (công nợ, báo cáo, két tiền mặt, xuất kế toán) tự trừ đúng mà
--     không phải sửa từng nơi.
--  2) Chính sách huỷ của studio (profiles): huỷ trước ≥ N ngày hoàn X% số đã
--     thu, muộn hơn hoàn Y%. App chỉ GỢI Ý số hoàn, studio sửa được.
--  3) studio_contracts.cancelled_at / cancel_reason: huỷ khi nào, vì sao.
--  4) contract_reschedules: lịch sử dời ngày (ngày cũ → ngày mới, lý do, phí).
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'contract_payments')
  then missing := missing || 'contract_payments'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'studio_contracts')
  then missing := missing || 'studio_contracts'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

-- ── 1) Khoản hoàn tiền ──────────────────────────────────────────────────────
alter table public.contract_payments drop constraint if exists contract_payments_kind_check;

alter table public.contract_payments add constraint contract_payments_kind_check
  check (kind in ('deposit', 'installment', 'final', 'other', 'refund'));

-- ── 2) Chính sách huỷ ───────────────────────────────────────────────────────
alter table public.profiles add column if not exists cancel_early_days smallint not null default 30;

alter table public.profiles add column if not exists cancel_early_refund_pct smallint not null default 50;

alter table public.profiles add column if not exists cancel_late_refund_pct smallint not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_cancel_policy_check') then
    alter table public.profiles
      add constraint profiles_cancel_policy_check
      check (cancel_early_days between 0 and 365
             and cancel_early_refund_pct between 0 and 100
             and cancel_late_refund_pct between 0 and 100);
  end if;
end $$;

-- ── 3) Huỷ khi nào, vì sao ──────────────────────────────────────────────────
alter table public.studio_contracts add column if not exists cancelled_at timestamptz;

alter table public.studio_contracts add column if not exists cancel_reason text;

create index if not exists contract_reschedules_contract_idx
  on public.contract_reschedules (contract_id, created_at desc);

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_addenda.sql — Khoá giá sau khi khách ký + phụ lục hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KHOÁ GIÁ SAU KHI KHÁCH KÝ + PHỤ LỤC HỢP ĐỒNG
--
-- Trước đây khách ký xong, studio vẫn sửa tự do bảng hạng mục: tổng tiền đổi,
-- bản khách đã ký không còn khớp, và không có dấu vết nào. Sau migration này:
--
--  1) Hợp đồng khách ĐÃ KÝ → hạng mục gốc (addendum_id is null) bất biến. Hàng
--     rào là trigger dưới DB, không chỉ là nút bị ẩn trên giao diện.
--  2) Muốn thêm/bớt dịch vụ → tạo PHỤ LỤC. Phụ lục chưa ký chỉ là bản nháp
--     (cột `lines` jsonb), KHÔNG nằm trong contract_items, nên mọi chỗ cộng tổng
--     tiền của app (công nợ, báo cáo, cổng khách, xuất kế toán) không đếm nó.
--  3) Khách ký phụ lục ở cổng khách (hoặc studio xác nhận thay khi đã thoả
--     thuận qua điện thoại) → máy chủ chép các dòng nháp thành contract_items
--     mang addendum_id. Từ lúc đó tổng hợp đồng = gốc + các phụ lục đã ký, và
--     các dòng ấy cũng bất biến.
--
-- Người đi qua được hàng rào: lời gọi KHÔNG có người dùng đăng nhập
-- (auth.uid() is null) — tức service role của các route máy chủ (đã tự kiểm
-- quyền, và là đường duy nhất chép phụ lục đã ký) và SQL Editor của chủ project.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.contract_items') is null or to_regclass('public.studio_contracts') is null then
    raise exception 'Thiếu bảng nền contract_items / studio_contracts. Hãy chạy supabase/setup-all.sql trước.';
  end if;
end $$;

create index if not exists contract_addenda_contract_idx on public.contract_addenda (contract_id);

alter table public.contract_items
  add column if not exists addendum_id uuid references public.contract_addenda (id) on delete cascade;

-- ── Hàng rào: hạng mục của hợp đồng đã ký là bất biến ───────────────────────
create or replace function public.guard_signed_contract_items()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  rows_to_check public.contract_items[];
  r public.contract_items;
  signed timestamptz;
  found_contract boolean;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  -- Xoá DÂY CHUYỀN (xoá hợp đồng / phụ lục → ON DELETE CASCADE): lệnh xoá hạng
  -- mục do trigger khoá ngoại của Postgres chạy, nên độ sâu trigger > 1. Lúc đó
  -- dòng hợp đồng cha VẪN còn thấy được, nên không dựa vào "cha còn không" được.
  -- Người dùng xoá hạng mục trực tiếp thì độ sâu = 1 → vẫn bị xét như thường.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;

  if tg_op = 'INSERT' then rows_to_check := array[new];
  elsif tg_op = 'DELETE' then rows_to_check := array[old];
  else rows_to_check := array[old, new];
  end if;

  foreach r in array rows_to_check loop
    signed := null;
    found_contract := false;
    select client_signed_at, true into signed, found_contract
      from public.studio_contracts where id = r.contract_id;
    -- Không thấy hợp đồng cha → không có gì để giữ.
    if not found_contract then
      continue;
    end if;
    -- Dòng của phụ lục đã ký: luôn khoá (phụ lục chưa ký không có dòng nào ở đây).
    if r.addendum_id is not null then
      raise exception 'contract_signed_locked' using hint = 'Hạng mục của phụ lục đã ký không sửa được.';
    end if;
    if signed is not null then
      raise exception 'contract_signed_locked' using hint = 'Khách đã ký hợp đồng — thêm/bớt dịch vụ bằng phụ lục.';
    end if;
  end loop;
  return coalesce(new, old);
end $$;

drop trigger if exists guard_signed_contract_items on public.contract_items;

create trigger guard_signed_contract_items
  before insert or update or delete on public.contract_items
  for each row execute function public.guard_signed_contract_items();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_vouchers.sql — Voucher / thẻ quà tặng của studio (chạy SAU contract_cancel_reschedule)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VOUCHER / THẺ QUÀ TẶNG CỦA STUDIO
--
-- Mùa 14/2, 8/3, 20/10, Tết là mùa bán thẻ quà "Voucher chụp ảnh 2 triệu".
-- Trước đây studio ghi sổ tay: không biết thẻ nào đã dùng, thẻ nào hết hạn,
-- và khách mang thẻ tới thì trừ tiền hợp đồng bằng cách… sửa giá.
--
-- CÁCH HẠCH TOÁN (quan trọng — sai là đếm tiền hai lần):
--   · Bán thẻ: tiền vào nhưng CHƯA phải doanh thu — studio còn nợ khách một
--     buổi chụp. Ghi ở studio_vouchers (price, paid), KHÔNG ghi contract_payments.
--   · Khách dùng thẻ ở hợp đồng: ghi MỘT khoản thu kind = 'voucher' bằng mệnh
--     giá. Lúc đó mới là doanh thu, và công nợ hợp đồng tự trừ đúng.
--   · Xoá khoản thu voucher → trigger trả thẻ về "còn hiệu lực" (dùng lại được).
--
-- Ghi thẻ CHỈ qua route máy chủ /api/studio/vouchers (service role) để mọi thao
-- tác vào nhật ký kèm người thật. Thành viên studio chỉ đọc.
--
-- Chạy SAU contract_cancel_reschedule.sql (cùng sửa ràng buộc kind của
-- contract_payments — bản ở đây là tập cha, gồm cả 'refund').
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.contract_payments') is null or to_regclass('public.studio_contracts') is null then
    raise exception 'Thiếu bảng nền contract_payments / studio_contracts. Hãy chạy supabase/setup-all.sql trước.';
  end if;
end $$;

create index if not exists studio_vouchers_owner_idx on public.studio_vouchers (owner_id, created_at desc);

-- Khoản thu loại 'voucher'.
alter table public.contract_payments drop constraint if exists contract_payments_kind_check;

alter table public.contract_payments add constraint contract_payments_kind_check
  check (kind in ('deposit', 'installment', 'final', 'other', 'refund', 'voucher'));

-- Xoá khoản thu voucher (ghi nhầm hợp đồng…) → thẻ quay về "còn hiệu lực".
create or replace function public.voucher_release_on_payment_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.kind = 'voucher' then
    update public.studio_vouchers
       set status = 'active', redeemed_contract_id = null, redeemed_payment_id = null, redeemed_at = null
     where redeemed_payment_id = old.id and status = 'redeemed';
  end if;
  return old;
end $$;

drop trigger if exists voucher_release_on_payment_delete on public.contract_payments;

create trigger voucher_release_on_payment_delete before delete on public.contract_payments
  for each row execute function public.voucher_release_on_payment_delete();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_vouchers_loyalty.sql — Voucher ưu đãi lần sau: giảm theo tiền / %, QR đặt lịch (chạy SAU studio_vouchers)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VOUCHER ƯU ĐÃI LẦN SAU (tặng khách đã ký hợp đồng)
--
-- Khác thẻ quà (studio_vouchers.sql) ở chỗ: studio TẶNG, không bán. Nên:
--   · Không có tiền vào lúc tặng (paid = true, price = 0 cho mọi màn tính trạng
--     thái "còn hiệu lực" dùng chung một luật).
--   · Dùng ở hợp đồng sau = một DÒNG GIẢM GIÁ (contract_items, unit_price âm),
--     KHÔNG phải khoản thu. Ghi thành khoản thu thì báo cáo doanh thu / quỹ
--     tiền mặt đếm cả tiền chưa bao giờ vào túi.
--   · Giảm theo số tiền (amount) HOẶC theo % tổng hợp đồng (percent, có thể
--     chặn trần max_discount).
--   · Không dùng được ở chính hợp đồng đã tặng nó (source_contract_id).
--   · public_token: link /voucher/<token> in trong mã QR — khách quét để đặt
--     lịch kèm mã, hoặc lưu ảnh voucher về điện thoại.
--
-- Đặt lịch kèm voucher: studio_bookings.voucher_code. Chỉ GHI NHỚ mã, chưa trừ;
-- trừ khi studio chuyển yêu cầu thành hợp đồng (lúc đó mới có tổng để tính %).
--
-- Chạy SAU studio_vouchers.sql. Chạy 1 lần trong Supabase SQL Editor. An toàn
-- khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.studio_vouchers') is null then
    raise exception 'Thiếu bảng studio_vouchers. Hãy chạy supabase/migrations/studio_vouchers.sql trước.';
  end if;
end $$;

alter table public.studio_vouchers add column if not exists kind text not null default 'gift';

alter table public.studio_vouchers add column if not exists discount_type text not null default 'amount';

alter table public.studio_vouchers add column if not exists percent smallint;

alter table public.studio_vouchers add column if not exists max_discount integer;

alter table public.studio_vouchers add column if not exists source_contract_id uuid references public.studio_contracts (id) on delete set null;

alter table public.studio_vouchers add column if not exists public_token text;

alter table public.studio_vouchers drop constraint if exists studio_vouchers_kind_check;

alter table public.studio_vouchers add constraint studio_vouchers_kind_check check (kind in ('gift', 'loyalty'));

alter table public.studio_vouchers drop constraint if exists studio_vouchers_discount_type_check;

alter table public.studio_vouchers add constraint studio_vouchers_discount_type_check check (discount_type in ('amount', 'percent'));

-- Voucher % không có mệnh giá cố định → nới "amount > 0" thành luật theo loại.
alter table public.studio_vouchers drop constraint if exists studio_vouchers_amount_check;

alter table public.studio_vouchers drop constraint if exists studio_vouchers_value_check;

alter table public.studio_vouchers add constraint studio_vouchers_value_check check (
  (discount_type = 'amount' and amount > 0)
  or (discount_type = 'percent' and percent between 1 and 100 and amount >= 0 and (max_discount is null or max_discount > 0))
);

create unique index if not exists studio_vouchers_public_token_key on public.studio_vouchers (public_token) where public_token is not null;

create index if not exists studio_vouchers_source_idx on public.studio_vouchers (source_contract_id) where source_contract_id is not null;

alter table public.studio_bookings add column if not exists voucher_code text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_voucher_program.sql — Chương trình voucher ưu đãi tự gắn mọi hợp đồng (chạy SAU studio_vouchers_loyalty)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHƯƠNG TRÌNH VOUCHER ƯU ĐÃI (tự gắn vào mọi hợp đồng)
--
-- Studio cài MỘT lần ở màn Voucher & thẻ quà: tặng khách X% giá trị hợp đồng
-- (có trần), dùng cho hợp đồng lần sau. Chương trình TẮT sẵn — studio bật mới
-- có hiệu lực.
--
-- Vòng đời trên từng hợp đồng (không cần studio bấm gì):
--   · Chưa ký       → cổng khách hiện "nhận voucher lên đến …" để thu hút chốt.
--   · Khách đã ký, chưa đủ điều kiện → "voucher kích hoạt khi studio xác nhận cọc".
--   · Khách ký + studio xác nhận cọc (có lần thu) + studio ký → máy chủ PHÁT
--     voucher thật (studio_vouchers, kind 'loyalty', program_issued) với số tiền
--     = % × tổng hợp đồng lúc đó.
--   · Hợp đồng bị huỷ → voucher chưa dùng tự huỷ (trigger bên dưới).
--
-- Từng hợp đồng chỉnh được: studio_contracts.loyalty_percent
--   null = theo chương trình · 0 = tắt cho hợp đồng này · n = n% riêng.
--
-- Chạy SAU studio_vouchers_loyalty.sql. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.studio_vouchers') is null then
    raise exception 'Thiếu bảng studio_vouchers. Hãy chạy supabase/voucher-uu-dai.sql trước.';
  end if;
end $$;

alter table public.studio_contracts add column if not exists loyalty_percent smallint;

alter table public.studio_contracts drop constraint if exists studio_contracts_loyalty_percent_check;

alter table public.studio_contracts add constraint studio_contracts_loyalty_percent_check
  check (loyalty_percent is null or loyalty_percent between 0 and 100);

-- Voucher do chương trình phát: mỗi hợp đồng đúng MỘT cái, kể cả khi cổng khách
-- và màn studio cùng mở một lúc (insert trùng thì chỉ một bên thắng).
alter table public.studio_vouchers add column if not exists program_issued boolean not null default false;

create unique index if not exists studio_vouchers_program_one_per_contract
  on public.studio_vouchers (source_contract_id) where program_issued;

-- Hợp đồng bị huỷ → voucher ưu đãi CHƯA DÙNG của nó tự huỷ.
create or replace function public.voucher_void_on_contract_cancel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.studio_vouchers
       set status = 'void'
     where source_contract_id = new.id and kind = 'loyalty' and status = 'active';
  end if;
  return new;
end $$;

drop trigger if exists voucher_void_on_contract_cancel on public.studio_contracts;

create trigger voucher_void_on_contract_cancel after update of status on public.studio_contracts
  for each row execute function public.voucher_void_on_contract_cancel();

-- ── Phạm vi áp dụng ─────────────────────────────────────────────────────────
-- wedding_only: chương trình chỉ cho dùng voucher ở hợp đồng GÓI PHÓNG SỰ CƯỚI.
-- applies_to trên từng voucher chốt luật lúc phát ('wedding' | null = mọi gói),
-- để studio đổi cài đặt sau này không làm đổi voucher khách đang cầm.
alter table public.studio_voucher_program add column if not exists wedding_only boolean not null default true;

alter table public.studio_vouchers add column if not exists applies_to text;

alter table public.studio_vouchers drop constraint if exists studio_vouchers_applies_to_check;

alter table public.studio_vouchers add constraint studio_vouchers_applies_to_check check (applies_to is null or applies_to in ('wedding'));

-- ── Gói được áp dụng (studio tự chọn) ───────────────────────────────────────
-- package_names: tên các gói trong bảng giá (studio_pricelist.name) mà voucher
-- được dùng. Rỗng / null = mọi gói. Voucher chốt danh sách lúc phát
-- (applies_packages) — studio đổi cài đặt sau không đổi voucher khách đang cầm.
-- (wedding_only / applies_to của bản trước không còn dùng.)
alter table public.studio_voucher_program add column if not exists package_names text[];

alter table public.studio_vouchers add column if not exists applies_packages text[];

-- ── Mốc % theo giá trị hợp đồng khách chốt ──────────────────────────────────
-- tiers = [{ "min": 0, "percent": 5 }, { "min": 15000000, "percent": 7 }, …]:
-- hợp đồng CHỐT từ `min` đồng trở lên được tặng voucher `percent`%. Lúc phát,
-- % được chốt vào voucher (cột percent) — hợp đồng sau dùng đúng % đó, tính
-- trên giá trị hợp đồng sau, có trần max_discount.
alter table public.studio_voucher_program add column if not exists tiers jsonb;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_audit_log.sql — Nhật ký thao tác tiền & hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists studio_audit_log_owner_idx on public.studio_audit_log (owner_id, created_at desc);

create index if not exists studio_audit_log_contract_idx on public.studio_audit_log (contract_id, created_at desc);

create or replace function public.audit_write(
  p_owner uuid, p_action text, p_entity text, p_entity_id uuid, p_contract uuid,
  p_summary text, p_before jsonb, p_after jsonb
) returns void language sql security definer set search_path = public as $$
  insert into public.studio_audit_log (owner_id, actor_id, action, entity, entity_id, contract_id, summary, before, after)
  values (p_owner, auth.uid(), p_action, p_entity, p_entity_id, p_contract, p_summary, p_before, p_after);
$$;

create or replace function public.audit_vnd(n bigint) returns text language sql immutable as $$
  select replace(to_char(coalesce(n, 0), 'FM999,999,999,999,990'), ',', '.') || 'đ';
$$;

-- ── Khoản thu ───────────────────────────────────────────────────────────────
create or replace function public.audit_contract_payments()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.contract_payments; o uuid; s text;
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' and (old.amount, old.kind, old.paid_at, old.method)
     is not distinct from (new.amount, new.kind, new.paid_at, new.method) then
    return null;  -- chỉ đổi ảnh chứng từ / số phiếu: không phải thay đổi tiền
  end if;
  select owner_id into o from public.studio_contracts where id = r.contract_id;
  if o is null then return null; end if;
  s := case tg_op
         when 'INSERT' then 'Ghi thu ' || audit_vnd(new.amount)
         when 'DELETE' then 'Xoá khoản thu ' || audit_vnd(old.amount) || ' ngày ' || to_char(old.paid_at, 'DD/MM/YYYY')
         else 'Sửa khoản thu ' || audit_vnd(old.amount) || ' → ' || audit_vnd(new.amount)
       end;
  perform audit_write(o, 'payment.' || lower(tg_op), 'payment', r.id, r.contract_id, s,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

drop trigger if exists audit_contract_payments on public.contract_payments;

create trigger audit_contract_payments after insert or update or delete on public.contract_payments
  for each row execute function public.audit_contract_payments();

-- ── Khoản chi ───────────────────────────────────────────────────────────────
create or replace function public.audit_studio_expenses()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.studio_expenses; s text;
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'UPDATE' and (old.amount, old.title, old.spent_at, old.category)
     is not distinct from (new.amount, new.title, new.spent_at, new.category) then
    return null;
  end if;
  s := case tg_op
         when 'INSERT' then 'Ghi chi ' || audit_vnd(new.amount) || ' · ' || coalesce(nullif(new.title, ''), 'không tên')
         when 'DELETE' then 'Xoá khoản chi ' || audit_vnd(old.amount) || ' · ' || coalesce(nullif(old.title, ''), 'không tên')
         else 'Sửa khoản chi ' || audit_vnd(old.amount) || ' → ' || audit_vnd(new.amount)
       end;
  perform audit_write(r.owner_id, 'expense.' || lower(tg_op), 'expense', r.id, r.contract_id, s,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

drop trigger if exists audit_studio_expenses on public.studio_expenses;

create trigger audit_studio_expenses after insert or update or delete on public.studio_expenses
  for each row execute function public.audit_studio_expenses();

-- ── Hợp đồng: chỉ những trường có hệ quả (trạng thái, ngày, tiền, khách) ──────
create or replace function public.audit_studio_contracts()
returns trigger language plpgsql security definer set search_path = public as $$
declare parts text[] := '{}';
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'DELETE' then
    perform audit_write(old.owner_id, 'contract.delete', 'contract', old.id, old.id,
      'Xoá hợp đồng ' || coalesce(old.code || ' · ', '') || coalesce(old.title, ''), to_jsonb(old), null);
    return null;
  end if;
  if old.status is distinct from new.status then parts := parts || ('trạng thái ' || old.status || ' → ' || new.status); end if;
  if old.event_date is distinct from new.event_date then
    parts := parts || ('ngày chụp ' || coalesce(to_char(old.event_date, 'DD/MM/YYYY'), '—') || ' → ' || coalesce(to_char(new.event_date, 'DD/MM/YYYY'), '—'));
  end if;
  if old.deposit is distinct from new.deposit then parts := parts || ('cọc ' || audit_vnd(old.deposit) || ' → ' || audit_vnd(new.deposit)); end if;
  if old.client_name is distinct from new.client_name then parts := parts || ('tên khách “' || coalesce(old.client_name, '') || '” → “' || coalesce(new.client_name, '') || '”'); end if;
  if old.client_phone is distinct from new.client_phone then parts := parts || 'SĐT khách'::text; end if;
  if array_length(parts, 1) is null then return null; end if;
  perform audit_write(new.owner_id, 'contract.update', 'contract', new.id, new.id,
    'Sửa ' || array_to_string(parts, ', '),
    jsonb_build_object('status', old.status, 'event_date', old.event_date, 'deposit', old.deposit, 'client_name', old.client_name, 'client_phone', old.client_phone),
    jsonb_build_object('status', new.status, 'event_date', new.event_date, 'deposit', new.deposit, 'client_name', new.client_name, 'client_phone', new.client_phone));
  return null;
end $$;

drop trigger if exists audit_studio_contracts on public.studio_contracts;

create trigger audit_studio_contracts after update or delete on public.studio_contracts
  for each row execute function public.audit_studio_contracts();

-- ── Hạng mục: MỘT dòng nhật ký cho mỗi lần lưu, không phải mỗi hạng mục ─────
-- Trình sửa hợp đồng lưu bằng "xoá hết rồi chèn lại", nên ghi theo từng dòng
-- sẽ ra 20 dòng nhật ký cho một cú bấm Lưu. Trigger mức câu lệnh gom lại.
create or replace function public.audit_contract_items_stmt()
returns trigger language plpgsql security definer set search_path = public as $$
declare g record;
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'INSERT' then
    for g in
      select n.contract_id, c.owner_id, count(*) as cnt, sum(n.qty::bigint * n.unit_price)::bigint as tot,
             jsonb_agg(jsonb_build_object('name', n.name, 'qty', n.qty, 'unit_price', n.unit_price) order by n.position) as lines
        from new_rows n join public.studio_contracts c on c.id = n.contract_id
       group by n.contract_id, c.owner_id
    loop
      perform audit_write(g.owner_id, 'items.save', 'contract', g.contract_id, g.contract_id,
        'Lưu ' || g.cnt || ' hạng mục · tổng ' || audit_vnd(g.tot), null, jsonb_build_object('lines', g.lines));
    end loop;
  else
    for g in
      select o.contract_id, c.owner_id, count(*) as cnt, sum(o.qty::bigint * o.unit_price)::bigint as tot,
             jsonb_agg(jsonb_build_object('name', o.name, 'qty', o.qty, 'unit_price', o.unit_price) order by o.position) as lines
        from old_rows o join public.studio_contracts c on c.id = o.contract_id
       group by o.contract_id, c.owner_id
    loop
      perform audit_write(g.owner_id, 'items.clear', 'contract', g.contract_id, g.contract_id,
        'Gỡ ' || g.cnt || ' hạng mục cũ · tổng ' || audit_vnd(g.tot), jsonb_build_object('lines', g.lines), null);
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists audit_contract_items_ins on public.contract_items;

create trigger audit_contract_items_ins after insert on public.contract_items
  referencing new table as new_rows for each statement execute function public.audit_contract_items_stmt();

drop trigger if exists audit_contract_items_del on public.contract_items;

create trigger audit_contract_items_del after delete on public.contract_items
  referencing old table as old_rows for each statement execute function public.audit_contract_items_stmt();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_crew_milestone.sql — Phân công thợ theo mốc thời gian của hợp đồng (chạy SAU crew_profile_show)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Phân công thợ theo MỐC THỜI GIAN của hợp đồng
--
-- Một hợp đồng có nhiều mốc (đãi trước, thử đồ, lễ gia tiên…) nằm trong
-- studio_events. Trước đây thợ chỉ gán được vào buổi chính (event_date của hợp
-- đồng). Nay mỗi phân công có thể trỏ tới một mốc: lịch của thợ lấy ngày/giờ
-- của mốc đó và tên hiện là "<tên mốc> · <tên hợp đồng>".
--
-- event_id null = buổi chính như cũ. Xoá mốc thì phân công KHÔNG mất theo —
-- chỉ rơi về buổi chính (on delete set null).
--
-- Chạy SAU crew_profile_show.sql. Idempotent.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.contract_crew
  add column if not exists event_id uuid references public.studio_events (id) on delete set null;

create index if not exists contract_crew_event_idx on public.contract_crew (event_id);

-- Nhớ: Supabase → Settings → API → Reload schema cache sau khi chạy.


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_item_tier_milestone.sql — Hạng mục chính/phụ và gắn hạng mục vào mốc lịch
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Hạng mục CHÍNH / PHỤ và gắn hạng mục vào MỐC LỊCH
--
-- tier: 'main' = hạng mục chính (vd: Chụp phóng sự ngày cưới), 'sub' = hạng
--       mục phụ đi kèm (album, ảnh phóng, đãi trước…). NULL = chưa phân loại —
--       hợp đồng cũ giữ nguyên như trước.
--
-- event_id: hạng mục này đã được thêm thành một mốc trong studio_events (vd:
--       hạng mục "Đãi trước" → mốc "Đãi trước" ngày 18/10). Xoá mốc thì hạng
--       mục vẫn còn, chỉ mất liên kết (on delete set null).
--
-- Idempotent, chạy lại nhiều lần vô hại.
-- ============================================================================

alter table public.contract_items add column if not exists tier text;

alter table public.contract_items
  add column if not exists event_id uuid references public.studio_events (id) on delete set null;

create index if not exists contract_items_event_idx on public.contract_items (event_id);

comment on column public.contract_items.tier is
  'main = hạng mục chính, sub = hạng mục phụ; NULL = chưa phân loại.';

comment on column public.contract_items.event_id is
  'Mốc lịch (studio_events) tạo từ hạng mục này; NULL = không gắn mốc.';

-- Nhớ: Supabase → Settings → API → Reload schema cache sau khi chạy.


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_final_links.sql — Link album & video hoàn thiện dán tay trên hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LINK ALBUM & VIDEO HOÀN THIỆN TRÊN HỢP ĐỒNG
--
-- Studio dán link album hoàn thiện (Drive / Google Photos / album mstudo…) và
-- link video (YouTube / Drive / Vimeo — mỗi dòng một link, có thể "Tên | link")
-- ngay ở tab Sản phẩm của hợp đồng. Cổng khách /portal/<token> hiện chúng ra.
-- Chưa chạy file này thì mọi thứ khác vẫn chạy, chỉ là chưa lưu được 2 ô này.
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists final_album_url  text,
  add column if not exists final_video_urls text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_final_originals.sql — Link toàn bộ file gốc + dấu đã gửi link trang riêng cho khách
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LINK TOÀN BỘ FILE GỐC + DẤU ĐÃ GỬI LINK TRANG RIÊNG CHO KHÁCH
--
-- • final_originals_url: link thư mục toàn bộ file gốc (Drive / Google Photos /
--   Fshare…) studio dán ở tab Sản phẩm của hợp đồng — khách tải ở mục "Tải về"
--   của trang riêng /portal/<token>.
-- • portal_link_sent_at: lần đầu hệ thống gửi link trang riêng cho khách khi
--   hợp đồng chuyển sang Hoàn thành — để đổi trạng thái qua lại không gửi lặp.
-- Chạy SAU contract_final_links.sql. Chạy 1 lần trong Supabase SQL Editor.
-- An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists final_originals_url text,
  add column if not exists portal_link_sent_at timestamptz;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/fix_google_signup_trigger.sql — Vá đăng nhập Google báo server_error
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VÁ — Đăng nhập Google báo "server_error"
-- Chạy MỘT LẦN trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
--
-- Vì sao cần: khi Google trả người dùng về, Supabase INSERT một dòng vào
-- auth.users; trigger on_auth_user_created chạy NGAY TRONG cùng transaction đó
-- để tạo hồ sơ ở public.profiles. Nếu insert hồ sơ lỗi (thiếu cột sau khi đổi
-- schema, ràng buộc check/unique, email null…) thì CẢ transaction bị rollback:
-- tài khoản không được lưu, và Supabase trả về
--     ?error=server_error&error_code=unexpected_failure
--      &error_description=Database+error+saving+new+user
-- — đúng chữ "server_error" mà người dùng nhìn thấy ở màn hình đăng nhập.
--
-- Bản vá này làm hai việc:
--   1. Không để email null làm vỡ ràng buộc NOT NULL (tài khoản Google hiếm khi
--      thiếu email, nhưng vẫn có thể).
--   2. Bọc exception: nếu tạo hồ sơ hỏng thì GHI CẢNH BÁO rồi cho đăng nhập đi
--      tiếp, thay vì huỷ luôn việc tạo tài khoản. Hồ sơ thiếu có thể vá sau
--      (xem phần backfill ở cuối file) — mất hồ sơ vẫn hơn mất tài khoản.
-- ============================================================================

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role, is_active)
  values (
    new.id,
    -- profiles.email là NOT NULL; auth.users.email có thể null với một số
    -- provider, nên luôn có giá trị dự phòng.
    coalesce(new.email, new.raw_user_meta_data ->> 'email', new.id::text),
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      new.email,
      ''
    ),
    'photographer',
    true   -- self-serve: new sign-ups (incl. Google) can create albums right away
  )
  on conflict (id) do nothing;
  return new;
exception
  when others then
    -- KHÔNG raise lại: raise sẽ rollback cả việc tạo auth.users và biến thành
    -- "Database error saving new user" → server_error ở màn hình đăng nhập.
    raise warning 'handle_new_user failed for % : % (%)', new.id, sqlerrm, sqlstate;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Backfill: tạo hồ sơ cho các tài khoản đã đăng ký nhưng chưa có profile ────
-- (gồm cả những tài khoản từng bị lỗi trigger trước khi chạy bản vá này)
insert into public.profiles (id, email, full_name, role, is_active)
select
  u.id,
  coalesce(u.email, u.raw_user_meta_data ->> 'email', u.id::text),
  coalesce(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'name',
    u.email,
    ''
  ),
  'photographer',
  true
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

-- ── Kiểm tra sau khi chạy: phải trả về 0 dòng ────────────────────────────────
-- select u.id, u.email
-- from auth.users u
-- left join public.profiles p on p.id = u.id
-- where p.id is null;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_quyen_rpc_storage.sql — Vá bảo mật: RPC chỉ service-role, số phiếu thu, storage, crew_account, affiliate_codes
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VÁ BẢO MẬT — quyền gọi RPC, bộ đếm số phiếu thu, storage, crew_account,
-- affiliate_codes.
-- Chạy MỘT LẦN trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
--
-- Các file gốc (atomic_redemptions.sql, accounting.sql, schema.sql,
-- wedding_invitations.sql, crew_profile_show.sql) cũng đã được sửa y như dưới
-- đây — để project MỚI dựng ra đúng ngay, và chạy lại một file gốc cũ không mở
-- lại lỗ. File này là phần vá cho project ĐANG CHẠY.
-- ============================================================================

-- ── 1) RPC SECURITY DEFINER chỉ cho service-role ─────────────────────────────
-- Bốn hàm này nhận `p_user_id` từ người gọi và chạy với quyền chủ hàm (bỏ qua
-- RLS). Supabase mặc định cấp EXECUTE cho anon + authenticated, nên bất kỳ ai
-- cầm anon key đều gọi thẳng được qua /rest/v1/rpc: tự kích hoạt dùng thử cho
-- tài khoản người khác, đốt lượt dùng của mã giảm giá, sinh mã affiliate hộ
-- người khác… App chỉ gọi chúng từ API route bằng service-role (sau khi đã tự
-- kiểm đăng nhập), nên thu hồi hết quyền của client là không vỡ gì.
--
-- Bọc trong to_regprocedure: database chưa có hàm nào thì bỏ qua hàm đó, không
-- làm hỏng cả lượt chạy.
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.redeem_discount_trial(text, uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean)',
    'public.start_free_trial(uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean)',
    'public.consume_discount_code(text)',
    'public.get_or_create_affiliate_code(uuid, text)'
  ] loop
    if to_regprocedure(fn) is null then
      raise notice 'bỏ qua %: hàm chưa tồn tại', fn;
      continue;
    end if;
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

-- ── 2) next_receipt_no: chỉ cấp số cho studio CỦA MÌNH ───────────────────────
-- Bản cũ nhận `p_owner` tuỳ ý: một tài khoản bất kỳ đăng nhập rồi gọi RPC với
-- id của studio khác là đẩy được bộ đếm số phiếu của họ (dãy số thủng lỗ chỗ —
-- đúng thứ kế toán không giải thích được). Giờ người gọi phải là chủ hoặc nhân
-- viên của studio đó (is_studio_member — nhân viên in phiếu với p_owner là id
-- chủ studio), hoặc là service-role.
create or replace function public.next_receipt_no(p_owner uuid, p_year integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_studio_member(p_owner) then
    raise exception 'không có quyền cấp số phiếu cho studio này' using errcode = '42501';
  end if;
  insert into public.studio_receipt_seq (owner_id, year, last_no)
  values (p_owner, p_year, 1)
  on conflict (owner_id, year)
  do update set last_no = public.studio_receipt_seq.last_no + 1
  returning last_no into v_no;
  return v_no;
end;
$$;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- 1) Bốn hàm RPC KHÔNG còn anon/authenticated (chỉ postgres, service_role):
-- select p.proname, r.rolname
-- from pg_proc p
-- cross join lateral aclexplode(p.proacl) a
-- join pg_roles r on r.oid = a.grantee
-- where p.proname in ('start_free_trial', 'redeem_discount_trial',
--                     'consume_discount_code', 'get_or_create_affiliate_code')
-- order by 1, 2;
--
-- 2) Policy storage còn lại:
-- select policyname, cmd, roles from pg_policies
-- where schemaname = 'storage' and tablename = 'objects' order by 1;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vai_tro_tho_tu_dat.sql — Vai trò thợ studio tự đặt (đổi tên / ẩn / thêm vai trò) + bỏ ràng buộc vai trò contract_crew (chạy SAU crew_role_makeup)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VAI TRÒ THỢ STUDIO TỰ ĐẶT (tab "Đội ngũ thợ")
--
-- Vì sao: bảy vai trò có sẵn (Photographer, Cameraman, Trang điểm, Làm tóc,
-- Trợ lý, Sửa ảnh / Dựng phim, Khác) không đủ cho mọi studio — có nơi cần
-- "Flycam", "Stylist", "MC", "Thợ in album". Trước bản này họ chỉ còn cách chọn
-- "Khác", rồi bảng lương, cổng thợ, tin Zalo gửi thợ đều hiện "Khác".
--
-- Bảng studio_crew_roles giữ HAI loại dòng (xem src/lib/crew-roles.ts):
--   • key = khoá có sẵn (vd 'makeup') → ĐÈ vai trò có sẵn: đổi tên (label khác
--     rỗng), ẩn khỏi ô chọn (active = false), đổi thứ tự (position).
--   • key = 'c_xxxxxxxx'              → vai trò studio tự thêm; `kinds` = nhóm
--     hợp đồng (shoot / makeup / combo) mà nó hiện trong ô chọn.
-- Xoá vai trò tự thêm là xoá MỀM (active = false): hợp đồng cũ đã gán vẫn tra
-- ra đúng tên.
--
-- contract_crew.role trước đây có CHECK chỉ nhận bảy khoá có sẵn → BỎ ràng buộc
-- đó (không tạo lại). studio_crew.role vốn là chữ tự do, không cần sửa.
--
-- Quyền: thành viên studio ĐỌC được (ô chọn ở hợp đồng cần); chỉ chủ studio và
-- quản lý toàn studio được SỬA — cùng mức với "gán chi nhánh" (canAssignBranch).
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'profiles')
  then missing := missing || 'profiles'; end if;
  if not exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'contract_crew')
  then missing := missing || 'contract_crew'; end if;

  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước (nó gồm cả schema nền lẫn migration này).',
      array_to_string(missing, ', ');
  end if;
end $$;

create index if not exists studio_crew_roles_owner_idx on public.studio_crew_roles (owner_id, position);

-- Vai trò tự đặt phải ghi được vào hợp đồng → bỏ ràng buộc bảy khoá cũ.
-- (crew_role_makeup.sql cũng không tạo lại nó khi bảng trên đã có.)
alter table public.contract_crew drop constraint if exists contract_crew_role_check;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/zalo_nguoi_nhan.sql — Nhớ người nhận Zalo cho hợp đồng/album
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- NHỚ NGƯỜI NHẬN ZALO CHO HỢP ĐỒNG / ALBUM
--
-- Khách tắt "cho phép tìm bằng SĐT" (hoặc SĐT trên hợp đồng không phải số
-- Zalo) thì "Gửi Zalo" theo SĐT báo không tìm thấy, studio phải mở danh sách
-- bạn chọn tay — MỖI LẦN gửi. Lưu người đã chọn lên hợp đồng/album để lần sau
-- nút thành "Gửi Zalo cho <tên>", một cú bấm là tới đúng người. Tin tự động
-- (autoNotify, cron) cũng dùng luôn người đã lưu.
--
-- • zalo_uid : uid Zalo người nhận (theo tài khoản Zalo của studio)
-- • zalo_name: tên bạn Zalo lúc chọn (hiện trên nút)
-- • zalo_self: personal_self.id của tài khoản Zalo studio lúc lưu — uid Zalo
--   chỉ có nghĩa với đúng tài khoản đã tra ra nó; studio đổi sang số Zalo khác
--   thì uid cũ bị bỏ qua, gửi lại theo SĐT như thường.
--
-- Chỉ máy chủ ghi các cột này (service-role, src/lib/zalo/send.ts) sau khi đã
-- lọc owner_id — không cần grant cột riêng (hai bảng không dùng grant theo cột).
-- Bản web chịu được lúc CHƯA chạy file này: thiếu cột thì không nhớ gì, gửi
-- như cũ.
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists zalo_uid  text,
  add column if not exists zalo_name text,
  add column if not exists zalo_self text;

alter table public.albums
  add column if not exists zalo_uid  text,
  add column if not exists zalo_name text,
  add column if not exists zalo_self text;

-- Tra "hợp đồng khác cùng khách đã có người nhận" (lọc owner + tài khoản Zalo).
create index if not exists studio_contracts_zalo_saved_idx
  on public.studio_contracts (owner_id, zalo_self, updated_at desc)
  where zalo_uid is not null;

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tang_toc_thu_vien_album.sql — Tăng tốc thư viện album: chỉ mục, hàm đếm album_library_stats, policy RLS dạng initPlan (chạy SAU album_dislikes)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- TĂNG TỐC THƯ VIỆN ALBUM (/dashboard/albums, /dashboard)
--
-- Vì sao chậm: thư viện đếm ảnh / lượt chọn / ảnh "không thích" bằng embed
-- `photos(count), selections(count), dislikes(count)` trên MỌI album, qua client
-- có RLS. Policy của ba bảng đó là `exists (select 1 from albums a where … and
-- (a.owner_id = auth.uid() or public.is_admin()))` — Postgres gọi auth.uid() và
-- is_admin() (một câu SELECT trên profiles) LẠI cho TỪNG DÒNG ảnh. Studio vài
-- trăm album × vài trăm ảnh là hàng chục nghìn lần gọi chỉ để ra mấy con số.
--
-- File này làm ba việc, KHÔNG đổi ai được thấy gì:
--   1. Chỉ mục cho đúng các câu thư viện chạy (sắp theo updated_at, ảnh bìa dự
--      phòng theo position, đếm album đã tạo trong tháng).
--   2. Hàm album_library_stats(p_owner): một lượt trả đủ số đếm + ảnh bìa dự
--      phòng cho mọi album của MỘT chủ. Quyền gọi giữ ĐÚNG như RLS hiện tại của
--      albums: chính chủ hoặc admin. Nhân viên studio KHÔNG đọc được album của
--      chủ qua RLS hôm nay, nên hàm này cũng không mở cửa đó.
--   3. Viết lại bốn policy albums / photos / selections / dislikes sang dạng
--      `(select auth.uid())` / `(select public.is_admin())`: Postgres tính MỘT
--      lần mỗi câu (initPlan) thay vì mỗi dòng. Ý nghĩa giữ nguyên từng chữ.
--
-- Chưa chạy file này thì app vẫn chạy như cũ (src/lib/album-rows.ts tự lùi về
-- đường embed). Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

-- ── 1) Chỉ mục ──────────────────────────────────────────────────────────────
-- Ảnh bìa dự phòng = ảnh có position nhỏ nhất của album; cũng là thứ tự trang
-- khách đọc ảnh.
create index if not exists photos_album_position_idx on public.photos (album_id, position);

-- Danh sách album của một chủ, mới sửa lên đầu.
create index if not exists albums_owner_updated_idx on public.albums (owner_id, updated_at desc);

-- "Đã tạo N album tháng này" (PlanUsage) và trigger hạn mức enforce_album_quota.
create index if not exists album_creations_user_created_idx on public.album_creations (user_id, created_at);

-- Đã có từ schema nền / album_dislikes.sql — nhắc lại cho database dựng tay.
create index if not exists selections_album_idx on public.selections (album_id);

create index if not exists dislikes_album_idx on public.dislikes (album_id);

-- ── 2) album_library_stats ──────────────────────────────────────────────────
-- SECURITY DEFINER để bỏ qua RLS từng dòng — nên tự kiểm quyền ở đầu hàm, đúng
-- luật của policy albums_owner_all: owner_id = auth.uid() or is_admin().
create or replace function public.album_library_stats(p_owner uuid)
returns table (
  album_id            uuid,
  photo_count         bigint,
  pick_count          bigint,
  dislike_count       bigint,
  first_drive_file_id text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_owner = auth.uid() or public.is_admin()) then
    raise exception 'không có quyền xem thư viện album này' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    (select count(*) from public.photos p where p.album_id = a.id),
    (select count(*) from public.selections s where s.album_id = a.id),
    (select count(*) from public.dislikes d where d.album_id = a.id),
    -- Chỉ album CHƯA đặt cover_url mới cần ảnh bìa dự phòng.
    case when a.cover_url is null then
      (select p.drive_file_id from public.photos p
        where p.album_id = a.id
        order by p.position
        limit 1)
    end
  from public.albums a
  where a.owner_id = p_owner;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dem_anh_album_san.sql — Thư viện album: số ảnh từng album đếm sẵn bằng trigger, album_library_stats đọc số đó (chạy SAU tang_toc_thu_vien_album)
-- ══════════════════════════════════════════════════════════════════════════

-- ── 2) Trigger cấp câu lệnh trên photos ─────────────────────────────────────
create or replace function public.album_photo_counts_ins()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.album_photo_counts as c (album_id, photo_count)
  select n.album_id, count(*) from new_rows n group by n.album_id
  on conflict (album_id) do update set photo_count = c.photo_count + excluded.photo_count;
  return null;
end;
$$;

create or replace function public.album_photo_counts_del()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Album bị xoá kéo photos theo (on delete cascade): dòng đếm cũng đã/đang bị
  -- xoá theo albums, update không khớp dòng nào — vô hại.
  update public.album_photo_counts c
     set photo_count = greatest(c.photo_count - d.n, 0)
    from (select o.album_id, count(*) as n from old_rows o group by o.album_id) d
   where c.album_id = d.album_id;
  return null;
end;
$$;

-- Ảnh chuyển sang album khác (hiếm). Cấp DÒNG vì Postgres không cho transition
-- table đi cùng danh sách cột `update of album_id`.
create or replace function public.album_photo_counts_move()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.album_photo_counts
     set photo_count = greatest(photo_count - 1, 0)
   where album_id = old.album_id;
  insert into public.album_photo_counts as c (album_id, photo_count)
  values (new.album_id, 1)
  on conflict (album_id) do update set photo_count = c.photo_count + 1;
  return null;
end;
$$;

drop trigger if exists photos_count_ins on public.photos;

create trigger photos_count_ins
  after insert on public.photos
  referencing new table as new_rows
  for each statement execute function public.album_photo_counts_ins();

drop trigger if exists photos_count_del on public.photos;

create trigger photos_count_del
  after delete on public.photos
  referencing old table as old_rows
  for each statement execute function public.album_photo_counts_del();

drop trigger if exists photos_count_move on public.photos;

create trigger photos_count_move
  after update of album_id on public.photos
  for each row
  when (old.album_id is distinct from new.album_id)
  execute function public.album_photo_counts_move();

-- ── 3) album_library_stats đọc số đếm sẵn ───────────────────────────────────
-- Giống hệt bản trong tang_toc_thu_vien_album.sql, chỉ khác cột photo_count.
create or replace function public.album_library_stats(p_owner uuid)
returns table (
  album_id            uuid,
  photo_count         bigint,
  pick_count          bigint,
  dislike_count       bigint,
  first_drive_file_id text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not (p_owner = auth.uid() or public.is_admin()) then
    raise exception 'không có quyền xem thư viện album này' using errcode = '42501';
  end if;

  return query
  select
    a.id,
    -- Chưa có dòng đếm (album chưa từng có ảnh, hoặc bảng đếm vừa tạo) → đếm
    -- thẳng như cũ; album rỗng thì lượt đếm này gần như không tốn gì.
    coalesce(
      (select c.photo_count from public.album_photo_counts c where c.album_id = a.id),
      (select count(*) from public.photos p where p.album_id = a.id)
    ),
    (select count(*) from public.selections s where s.album_id = a.id),
    (select count(*) from public.dislikes d where d.album_id = a.id),
    case when a.cover_url is null then
      (select p.drive_file_id from public.photos p
        where p.album_id = a.id
        order by p.position
        limit 1)
    end
  from public.albums a
  where a.owner_id = p_owner;
end;
$$;

-- ── 4) Nạp số đếm từ dữ liệu hiện có ────────────────────────────────────────
-- Khoá photos trước (chặn ghi, vẫn cho đọc) để không lượt chèn ảnh nào lọt vào
-- giữa lúc đếm và lúc trigger có hiệu lực — vài giây với ~150.000 ảnh.
--
-- Bọc trong DO: `lock table` đứng trần chỉ chạy được trong transaction. SQL
-- Editor của Supabase chạy cả file trong một transaction nên không sao, nhưng
-- `psql -f` (tự commit từng câu) dừng ngay ở đây với "LOCK TABLE can only be
-- used in transaction blocks" — mọi migration phía sau không được cài. Một khối
-- DO là MỘT câu lệnh: khoá giữ suốt lượt đếm ở cả hai môi trường.
do $$
begin
  lock table public.photos in share row exclusive mode;

  insert into public.album_photo_counts (album_id, photo_count)
  select p.album_id, count(*) from public.photos p group by p.album_id
  on conflict (album_id) do update set photo_count = excluded.photo_count;

  -- Album từng có ảnh nhưng nay rỗng: câu trên không chạm tới → đưa về 0.
  update public.album_photo_counts c
     set photo_count = 0
   where c.photo_count <> 0
     and not exists (select 1 from public.photos p where p.album_id = c.album_id);
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/han_muc_album_may_chu.sql — Hạn mức album: bỏ qua khi máy chủ (service-role) tạo album cho hợp đồng — hết lỗi hợp đồng hoàn thành mà không có album giao khách
-- ══════════════════════════════════════════════════════════════════════════

-- ════════════════════════════════════════════════════════════════════════════
-- Hạn mức album: bỏ qua khi album được tạo PHÍA MÁY CHỦ (service_role).
--
-- Vì sao: luồng hợp đồng (khách ký → đang thực hiện → hoàn thành, app desktop,
-- cron) tạo album "Chọn ảnh · …" / "Giao khách · …" bằng service-role key ở máy
-- chủ (src/lib/studio-drive.ts → createAlbumFromFolder). Trigger
-- enforce_album_quota chặn mọi album is_gallery khi profiles.can_galleries tắt
-- — cột cũ, chỉ được đồng bộ từ gói khi admin gán gói — nên studio đã trả tiền
-- gói Studio vẫn có thể bị chặn ÂM THẦM: hợp đồng hoàn thành mà không có album
-- giao khách, màn hợp đồng còn báo nhầm "chưa có thư mục Drive".
--
-- Có mở lỗ hổng không: KHÔNG. `auth.role()` đọc claim `role` của JWT mà
-- PostgREST đã kiểm chữ ký; chỉ service-role key (chỉ nằm ở máy chủ, không bao
-- giờ xuống trình duyệt) mới mang role 'service_role'. Người dùng đăng nhập
-- (authenticated) và khách (anon) vẫn qua đủ hai chốt: quyền gallery + hạn mức
-- album/tháng. Máy chủ đã tự chốt quyền ở tầng ứng dụng trước khi tới đây
-- (requireStudio, xác thực desktop). Cùng cách nhận diện service-role với
-- accounting.sql / bao_mat_quyen_rpc_storage.sql.
--
-- Trigger albums_log_creation KHÔNG đổi: album tạo phía máy chủ vẫn được ghi
-- vào album_creations như cũ.
-- Chạy lại nhiều lần an toàn (create or replace).
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.enforce_album_quota()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim   integer;
  isadm boolean;
  cangal boolean;
  used  integer;
begin
  -- Album do máy chủ tạo (service-role) — quyền đã chốt ở tầng ứng dụng.
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  select monthly_album_limit, (role = 'admin'), can_galleries
    into lim, isadm, cangal
    from public.profiles where id = new.owner_id;

  if coalesce(new.is_gallery, false) then
    -- Only admins / permitted accounts may create delivery galleries.
    if not (coalesce(isadm, false) or coalesce(cangal, false)) then
      raise exception 'Tài khoản chưa được cấp quyền tạo gallery khách.'
        using errcode = 'P0001';
    end if;
    return new; -- galleries don't use the selection quota
  end if;
  if coalesce(isadm, false) then return new; end if;
  if lim is null then return new; end if;

  select count(*) into used
    from public.album_creations
    where user_id = new.owner_id
      and created_at >= date_trunc('month', now());

  if used >= lim then
    raise exception 'Đã đạt giới hạn % album trong tháng này.', lim
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/che_do_album_hop_dong.sql — Chế độ album của hợp đồng: album mặc định (mstudo desktop) hoặc nhập link ảnh riêng
-- ══════════════════════════════════════════════════════════════════════════

-- ════════════════════════════════════════════════════════════════════════════
-- Chế độ album của hợp đồng: studio_contracts.album_mode
--
--   'desktop' — Album mặc định: app mstudo desktop đổ ảnh lên cây thư mục Drive
--               của hợp đồng, máy chủ tự tạo album chọn ảnh và tự chuyển sang
--               giao khách (src/lib/studio-drive.ts).
--   'manual'  — Nhập link ảnh riêng: KHÔNG dựng thư mục Drive. Khách xác nhận
--               hợp đồng (ký / nhận cọc / studio duyệt) thì tạo MỘT album trống;
--               studio dán link Drive ảnh chọn, rồi link ảnh hoàn thiện vào CHÍNH
--               album đó — cùng một album đi từ chọn ảnh sang giao khách.
--   NULL      — hợp đồng tạo trước bản này: giữ nguyên hành vi tự động cũ.
--
-- Mã nguồn chịu được việc CHƯA chạy file này (đọc cột riêng, lỗi thiếu cột thì
-- coi như NULL) — xem src/lib/missing-column.ts.
-- Chạy lại nhiều lần an toàn.
-- ════════════════════════════════════════════════════════════════════════════

alter table public.studio_contracts
  add column if not exists album_mode text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'studio_contracts_album_mode_check'
      and conrelid = 'public.studio_contracts'::regclass
  ) then
    alter table public.studio_contracts
      add constraint studio_contracts_album_mode_check
      check (album_mode is null or album_mode in ('desktop', 'manual'));
  end if;
end $$;

comment on column public.studio_contracts.album_mode is
  'Chế độ album: desktop = album mặc định đồng bộ từ mstudo desktop; manual = studio tự dán link ảnh; NULL = hợp đồng cũ (hành vi tự động cũ).';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ai_providers.sql — API key AI nhập trong trang quản trị: key chung của admin + key riêng của từng studio (đã mã hoá)
-- ══════════════════════════════════════════════════════════════════════════

insert into public.admin_ai_providers (id) values (1) on conflict (id) do nothing;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/anh_in_tang.sql — Ảnh in tặng: số ảnh in theo hợp đồng + khách chọn ảnh in trong album giao khách
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- ẢNH IN TẶNG — khách chọn ảnh in ngay trong album giao khách.
--
-- • studio_contracts.print_quota: số ảnh in hợp đồng TẶNG khách (studio nhập ở
--   tab Sản phẩm). Trống / 0 = hợp đồng không tặng in → album giao khách không
--   hiện phần chọn ảnh in.
-- • print_picks: ảnh khách chọn để in (MỘT danh sách mỗi album). Bảng RIÊNG,
--   không gộp vào public.selections: selections là ảnh khách chọn để CHỈNH SỬA,
--   được Lọc ảnh / ZIP / thông báo / thống kê đọc ở cả chục chỗ — trộn vào là ảnh
--   in lẫn sang danh sách chỉnh sửa (cùng lý do public.dislikes tách riêng).
-- • albums.print_sent_at: lần cuối khách bấm "Gửi ảnh in cho studio".
-- • albums.print_copied_at: studio đã chép ảnh in vào thư mục "Ảnh in" trên
--   Drive → khoá phần chọn của khách (studio mở lại được).
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

alter table public.studio_contracts
  add column if not exists print_quota integer;

alter table public.albums
  add column if not exists print_sent_at   timestamptz,
  add column if not exists print_copied_at timestamptz;

create index if not exists print_picks_album_idx on public.print_picks (album_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/anh_in_album_le.sql — Ảnh in tặng cho album lẻ: số ảnh in nhập ngay trong album (chạy SAU anh_in_tang)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- ẢNH IN TẶNG CHO ALBUM LẺ (không thuộc hợp đồng nào).
--
-- albums.print_quota: số ảnh in tặng nhập ngay trong album (tab Giao khách).
-- Album của hợp đồng vẫn lấy số ở hợp đồng (studio_contracts.print_quota) —
-- máy chủ lấy số LỚN HƠN của hai nơi (src/lib/album-print.ts).
-- Chạy SAU anh_in_tang.sql. Chạy trên Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.albums
  add column if not exists print_quota integer;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/thiep_tang_tu_dong.sql — Tự tặng thiệp cưới online trước ngày cưới: lựa chọn tặng / không tặng của từng hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- TỰ TẶNG THIỆP CƯỚI ONLINE TRƯỚC NGÀY CƯỚI
--
-- Luật tự động "Trước ngày cưới → tặng thiệp cưới online" (src/lib/automations.ts,
-- gift_invitation): còn khoảng một tháng tới ngày thực hiện thì cron tự tạo thiệp
-- cưới online cho hợp đồng (điền sẵn tên, ngày, địa điểm) và gửi khách link để tự
-- sửa. Mặc định chỉ tặng hợp đồng GÓI PHÓNG SỰ CƯỚI.
--
-- Cột dưới đây là lựa chọn RIÊNG của studio cho từng hợp đồng:
--   • true  = tặng thiệp (kể cả hợp đồng không phải gói phóng sự)
--   • false = không tặng (kể cả gói phóng sự)
--   • null  = theo gói (gói phóng sự cưới thì tặng) — mặc định
--
-- Studio sửa cột này từ trang hợp đồng (bảng studio_contracts không dùng grant
-- theo cột, RLS của bảng là đủ). Bản web chịu được lúc CHƯA chạy file này: thiếu
-- cột thì mọi hợp đồng coi như "theo gói".
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists gift_invitation boolean;

comment on column public.studio_contracts.gift_invitation is
  'Tự tặng thiệp cưới online trước ngày cưới: true = tặng, false = không tặng, null = theo gói (phóng sự cưới thì tặng).';

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/thiep_tuy_chon_hop_dong.sql — Tuỳ chọn tặng thiệp của từng hợp đồng: tắt hẳn tặng thiệp, bật/tắt gửi link thiệp qua Zalo (chạy SAU thiep_tang_tu_dong)
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ke_hoach_cuoi.sql — Kế hoạch cưới của khách trên cổng khách: việc cần làm, ngân sách, lịch trình ngày cưới + bật/tắt theo hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KẾ HOẠCH CƯỚI CỦA KHÁCH (wedding planner) — /portal/<client_token>/ke-hoach
--
-- Khách book gói chụp cưới thì cổng khách có thêm một trang lên kế hoạch cưới:
-- việc cần làm theo mốc trước ngày cưới, ngân sách, lịch trình ngày cưới. Studio
-- xem được kế hoạch đó trong màn hợp đồng (ê-kíp biết giờ đón dâu, giờ làm lễ).
--
--  1) Bảng `wedding_plans` — MỘT dòng cho mỗi hợp đồng, tạo lúc khách mở trang
--     lần đầu. Ba danh sách để jsonb (xem src/lib/wedding-plan.ts) vì chúng chỉ
--     sống trong trang này, không bảng nào khác tham chiếu tới từng dòng.
--     `rev` tăng mỗi lần ghi: route máy chủ ghi kèm điều kiện `rev = <đã đọc>`,
--     nên cô dâu và chú rể cùng sửa trên hai máy không ghi đè mất việc của nhau.
--  2) Cột `studio_contracts.wedding_planner` — lựa chọn riêng của studio cho
--     từng hợp đồng: true = bật, false = tắt, null = theo gói (gói cưới thì bật).
--
-- Đọc: mọi thành viên studio. Ghi: CHỈ qua route máy chủ (service role) sau khi
-- đã kiểm SĐT khách — không cấp policy ghi nào cho authenticated.
--
-- Bản web chịu được lúc CHƯA chạy file này: thiếu bảng thì cổng khách đơn giản
-- không hiện kế hoạch cưới; thiếu cột thì mọi hợp đồng coi như "theo gói".
--
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.studio_contracts') is null then
    raise exception 'Thiếu bảng nền studio_contracts. Hãy chạy supabase/setup-all.sql trước.';
  end if;
end $$;

create index if not exists wedding_plans_owner_idx on public.wedding_plans (owner_id);

drop trigger if exists wedding_plans_set_updated_at on public.wedding_plans;

create trigger wedding_plans_set_updated_at
  before update on public.wedding_plans
  for each row execute function public.set_updated_at();

alter table public.studio_contracts
  add column if not exists wedding_planner boolean;

comment on column public.studio_contracts.wedding_planner is
  'Kế hoạch cưới trên cổng khách: true = bật, false = tắt, null = theo gói (gói cưới thì bật).';

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ke_hoach_cuoi_mo_rong.sql — Kế hoạch cưới mở rộng: khách mời & xếp bàn, nhà cung cấp, đội hỗ trợ, đồ cần mang, ảnh cần chụp, phong cách (chạy SAU ke_hoach_cuoi)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KẾ HOẠCH CƯỚI — MỞ RỘNG: khách mời & xếp bàn, nhà cung cấp, đội hỗ trợ ngày
-- cưới, đồ cần mang, ảnh cần chụp, phong cách (bảng màu, concept), cài đặt.
--
-- Thêm MỘT cột jsonb `extra` cho tất cả, thay vì một cột cho mỗi danh sách: cả
-- kế hoạch luôn được đọc và ghi trọn một dòng (kèm điều kiện `rev`), nên tách cột
-- không được gì, mà mỗi danh sách mới sau này lại phải thêm một migration.
-- Hình dạng (xem normalizePlan ở src/lib/wedding-plan.ts):
--   { guests: [...], vendors: [...], people: [...], packing: [...], shots: [...],
--     style: { colors, concept, links }, settings: { table_size, guests_expected } }
--
-- Bản web chịu được lúc CHƯA chạy file này: ba danh sách gốc (việc cần làm, ngân
-- sách, lịch trình ngày cưới) vẫn lưu được; các mục mới tạm ẩn với khách.
--
-- Chạy SAU migrations/ke_hoach_cuoi.sql. An toàn khi chạy lại.
-- ============================================================================

do $$
begin
  if to_regclass('public.wedding_plans') is null then
    raise exception 'Thiếu bảng wedding_plans. Hãy chạy supabase/migrations/ke_hoach_cuoi.sql trước.';
  end if;
end $$;

alter table public.wedding_plans
  add column if not exists extra jsonb not null default '{}'::jsonb;

comment on column public.wedding_plans.extra is
  'Kế hoạch cưới mở rộng: guests, vendors, people, packing, shots, style, settings (xem src/lib/wedding-plan.ts).';

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/luu_chon_anh_tung_phan.sql — Lưu lựa chọn ảnh của khách theo phần chênh trong một transaction: hàm save_album_selection (chạy SAU album_dislikes)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LƯU LỰA CHỌN ẢNH CỦA KHÁCH THEO PHẦN CHÊNH (POST /api/a/[slug]/select)
--
-- Vì sao: trang khách gửi lại TOÀN BỘ danh sách chọn mỗi ~250 ms khi khách bấm.
-- Bản cũ xoá sạch selections / dislikes của phiên rồi chèn lại hết:
--   • n lượt ghi cho mỗi lần bấm → O(n²) cả buổi chọn;
--   • xoá và chèn là hai lượt gọi rời — chèn hỏng là MẤT lựa chọn của khách;
--   • ~2n sự kiện Realtime mỗi lần lưu dội vào màn SelectionsView của studio;
--   • kiểm ảnh bằng `.in("id", …)` hàng nghìn UUID trên URL — gãy từ ~300 ảnh.
--
-- Hàm save_album_selection làm trọn trong MỘT transaction, mảng đi trong thân
-- POST (không qua URL):
--   1. Chỉ giữ ảnh THẬT SỰ thuộc album (join với photos theo album_id).
--   2. Xoá đúng những ảnh khách đã bỏ.
--   3. Upsert theo unique (album_id, photo_id, session_id) — dòng không đổi gì
--      thì KHÔNG bị ghi lại, nên không sinh sự kiện Realtime.
-- Như vậy mỗi lần bấm chỉ ghi đúng một hai dòng thay đổi.
--
-- Chỉ service_role gọi được (route dùng admin client, đã kiểm mật khẩu album).
-- Chưa chạy file này thì route tự lùi về đường cũ (đã sửa để ghi theo phần chênh).
-- Chạy 1 lần trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

-- Đã có từ schema nền / album_dislikes.sql — nhắc lại cho database dựng tay.
create index if not exists selections_session_idx on public.selections (album_id, session_id);

create index if not exists dislikes_session_idx on public.dislikes (album_id, session_id);

create or replace function public.save_album_selection(
  p_album_id     uuid,
  p_session_id   text,
  p_client_name  text,
  p_photo_ids    uuid[],
  p_notes        jsonb default '{}'::jsonb,
  -- null = client cũ không gửi danh sách "không thích" → không đụng bảng dislikes.
  p_disliked_ids uuid[] default null
)
returns table (pick_count integer, dislike_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_notes jsonb := coalesce(p_notes, '{}'::jsonb);
  v_want  uuid[];
  v_dis   uuid[];
begin
  -- Hai lượt lưu của cùng một phiên chạy lần lượt, không xen nhau.
  perform pg_advisory_xact_lock(hashtextextended(p_album_id::text || ':' || p_session_id, 0));

  -- ── Ảnh chọn ──────────────────────────────────────────────────────────────
  -- Chỉ giữ ảnh thuộc ĐÚNG album này; id lạ / của album khác bị bỏ qua.
  v_want := array(
    select distinct p.id
    from unnest(coalesce(p_photo_ids, '{}'::uuid[])) as u(id)
    join public.photos p on p.id = u.id and p.album_id = p_album_id
  );

  delete from public.selections s
  where s.album_id = p_album_id
    and s.session_id = p_session_id
    and not exists (select 1 from unnest(v_want) as w(id) where w.id = s.photo_id);

  insert into public.selections as s
    (album_id, photo_id, photo_name, session_id, client_name, client_note)
  select p_album_id, p.id, coalesce(p.name, ''), p_session_id,
         nullif(p_client_name, ''), nullif(v_notes ->> p.id::text, '')
  from public.photos p
  where p.album_id = p_album_id and p.id = any (v_want)
  on conflict (album_id, photo_id, session_id) do update
    set photo_name  = excluded.photo_name,
        client_name = excluded.client_name,
        client_note = excluded.client_note
    -- Dòng không đổi gì thì không ghi lại → không có sự kiện Realtime thừa.
    where (s.photo_name, s.client_name, s.client_note)
          is distinct from (excluded.photo_name, excluded.client_name, excluded.client_note);

  -- ── Ảnh không thích ───────────────────────────────────────────────────────
  if p_disliked_ids is not null then
    v_dis := array(
      select distinct p.id
      from unnest(p_disliked_ids) as u(id)
      join public.photos p on p.id = u.id and p.album_id = p_album_id
    );

    delete from public.dislikes d
    where d.album_id = p_album_id
      and d.session_id = p_session_id
      and not exists (select 1 from unnest(v_dis) as w(id) where w.id = d.photo_id);

    insert into public.dislikes as d
      (album_id, photo_id, photo_name, session_id, client_note)
    select p_album_id, p.id, coalesce(p.name, ''), p_session_id,
           nullif(v_notes ->> p.id::text, '')
    from public.photos p
    where p.album_id = p_album_id and p.id = any (v_dis)
    on conflict (album_id, photo_id, session_id) do update
      set photo_name  = excluded.photo_name,
          client_note = excluded.client_note
      where (d.photo_name, d.client_note)
            is distinct from (excluded.photo_name, excluded.client_note);
  end if;

  return query select cardinality(v_want), coalesce(cardinality(v_dis), 0);
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/chi_muc_bo_sung.sql — Chỉ mục bổ sung: tìm hợp đồng theo album, khoá ngoại photo_id, sự kiện theo hợp đồng, doanh thu theo ngày thu
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- CHỈ MỤC BỔ SUNG cho các câu lọc nóng và khoá ngoại chưa có chỉ mục
--
-- Không đổi dữ liệu, không đổi ai được thấy gì — chỉ thêm chỉ mục:
--
--   • studio_contracts(selection_album_id / gallery_album_id): trang khách
--     /a/[slug] và trang album trong dashboard tìm hợp đồng theo album. Hai cột
--     này còn là khoá ngoại `on delete set null` → mỗi lần XOÁ một album,
--     Postgres quét toàn bảng studio_contracts hai lượt để gỡ liên kết.
--   • selections / dislikes / album_photo_people (photo_id): khoá ngoại `on
--     delete cascade` tới photos mà chỉ mục hiện có đều KHÔNG bắt đầu bằng
--     photo_id → đồng bộ Drive xoá ảnh theo lô 200, mỗi ảnh quét toàn bảng.
--   • studio_events(contract_id): cổng khách và trang hợp đồng lọc theo cột này.
--   • studio_contracts(owner_id, event_date): danh sách hợp đồng của studio sắp
--     theo ngày, tra trùng lịch cùng ngày.
--   • contract_payments(paid_at): doanh thu theo tháng ở Tổng quan.
--
-- Bảng chưa có (project chưa chạy migration tương ứng) thì bỏ qua, để file này
-- không làm rollback cả cap-nhat.sql. Chạy lại nhiều lần vô hại.
-- ============================================================================

do $$
declare
  ix record;
begin
  for ix in
    select * from (values
      ('studio_contracts', 'studio_contracts_selection_album_idx', '(selection_album_id) where selection_album_id is not null', 'selection_album_id'),
      ('studio_contracts', 'studio_contracts_gallery_album_idx',   '(gallery_album_id) where gallery_album_id is not null',     'gallery_album_id'),
      ('studio_contracts', 'studio_contracts_owner_event_idx',     '(owner_id, event_date)',                                     'event_date'),
      ('selections',       'selections_photo_idx',                 '(photo_id)',                                                 'photo_id'),
      ('dislikes',         'dislikes_photo_idx',                   '(photo_id)',                                                 'photo_id'),
      ('album_photo_people','album_photo_people_photo_idx',        '(photo_id)',                                                 'photo_id'),
      ('studio_events',    'studio_events_contract_idx',           '(contract_id) where contract_id is not null',               'contract_id'),
      ('contract_payments','contract_payments_paid_at_idx',        '(paid_at)',                                                  'paid_at')
    ) as t(tbl, name, def, col)
  loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = ix.tbl and column_name = ix.col
    ) then
      execute format('create index if not exists %I on public.%I %s', ix.name, ix.tbl, ix.def);
    end if;
  end loop;
end $$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/binh_chon.sql — Bình chọn hệ thống: admin hỏi ý kiến mọi tài khoản, người dùng bỏ phiếu trong dashboard
-- ══════════════════════════════════════════════════════════════════════════

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'system_polls_audience_check') then
    alter table public.system_polls
      add constraint system_polls_audience_check check (audience in ('everyone', 'owners'));
  end if;
end $$;

create index if not exists system_polls_active_idx on public.system_polls (active, created_at desc);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/hop_dong_yeu_cau_studio.sql — Hợp đồng: tên cô dâu/chú rể, tên & ghi chú ngày chính, nội dung chuyển khoản chỉ số HĐ (tuỳ chọn kèm ngày)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Hợp đồng: tên cô dâu/chú rể, tên & ghi chú ngày chính, nội dung chuyển khoản
--
-- 1) studio_contracts.bride_name / groom_name — một hợp đồng cho cả hai nhà.
--    Trước đây chỉ có client_name (người ký), tên còn lại phải ghi vào ghi chú
--    rồi tự lục lại.
--
-- 2) studio_contracts.event_label / event_note — ngày chính tự đặt tên
--    ("Lễ nhà gái", "Ngày cưới"…) và ghi chú riêng cho ngày đó. Ngày phụ vẫn là
--    mốc lịch (studio_events, đã có cột note) nên hiện sẵn trên Lịch, lịch thợ,
--    Google Lịch và cổng khách.
--
-- 3) profiles.qr_note_date — nội dung chuyển khoản trên mã QR hợp đồng:
--      false (mặc định) → chỉ số hợp đồng
--      true             → số hợp đồng + ngày chính
--    Không còn tên đợt ("Cọc giữ lịch"…) hay tên khách trong nội dung. Mã đợt
--    MSxxxxxxxx chỉ thêm khi studio đã bật SePay (studio_bank_hooks.enabled).
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

alter table public.studio_contracts add column if not exists bride_name  text;

alter table public.studio_contracts add column if not exists groom_name  text;

alter table public.studio_contracts add column if not exists event_label text;

alter table public.studio_contracts add column if not exists event_note  text;

alter table public.profiles add column if not exists qr_note_date boolean not null default false;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dat_lich_chi_tiet.sql — Đặt lịch: nhiều gói, ngày chính/phụ, cô dâu/chú rể (studio_bookings.details); SĐT + địa chỉ cô dâu/chú rể trên hợp đồng (chạy SAU hop_dong_yeu_cau_studio)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Đặt lịch chi tiết + SĐT / địa chỉ cô dâu, chú rể trên hợp đồng
--
-- 1) studio_bookings.details (jsonb) — phần khách điền thêm ở form /book:
--      { packages: [{name, price}],            -- khách chọn NHIỀU gói
--        event_label: "Lễ nhà gái",            -- tên ngày chính (khách tự đặt)
--        extra_days: [{label, date}],          -- ngày phụ
--        bride: {name, phone, address},        -- đám cưới
--        groom: {name, phone, address} }
--    Một cột jsonb thay vì cả chục cột: đây là dữ liệu khách gửi, studio đọc
--    rồi chuyển thành hợp đồng — không lọc / sắp xếp theo từng trường.
--    package_name / package_price / preferred_date vẫn được ghi như cũ (tên
--    các gói nối lại, tổng giá, ngày chính) để mọi màn cũ vẫn đúng.
--
-- 2) studio_contracts.bride_phone / bride_address / groom_phone / groom_address.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

alter table public.studio_bookings add column if not exists details jsonb;

alter table public.studio_contracts add column if not exists bride_phone   text;

alter table public.studio_contracts add column if not exists bride_address text;

alter table public.studio_contracts add column if not exists groom_phone   text;

alter table public.studio_contracts add column if not exists groom_address text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/noi_dung_ck_tu_nhap.sql — Nội dung chuyển khoản QR hợp đồng: studio tự nhập (chèn {so_hd}, {ngay})
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- Nội dung chuyển khoản trên QR hợp đồng: thêm lựa chọn studio TỰ NHẬP
--
-- profiles.qr_note_template — null / rỗng = dùng lựa chọn có sẵn (chỉ số HĐ,
-- hoặc số HĐ + ngày theo qr_note_date). Có nội dung = dùng đúng chữ studio
-- nhập, chèn được {so_hd} và {ngay}; app tự bỏ dấu tiếng Việt. Studio đã bật
-- SePay thì mã đợt MS… vẫn tự thêm ở đầu.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

alter table public.profiles add column if not exists qr_note_template text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ghep_layout.sql — Ghép layout ảnh đăng mạng xã hội trong album giao khách: bật/tắt theo hợp đồng và album lẻ + bộ layout khách giữ 1 ngày
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- GHÉP LAYOUT ẢNH ĐĂNG MẠNG XÃ HỘI — khách tự ghép ảnh trong album giao khách.
--
-- • studio_contracts.collage_enabled: studio bật / tắt cho từng hợp đồng.
--   MẶC ĐỊNH BẬT: hợp đồng tạo mới là khách có ngay; hợp đồng đã có cũng được
--   bật khi chạy file này. Chỉ có tác dụng với studio gói Photographer Plus /
--   Studio (planAllowsCollage trong src/lib/plans.ts) — gói khác album không
--   hiện nút ghép layout dù cột này là true.
-- • albums.collage_enabled: như trên nhưng cho ALBUM LẺ (album không thuộc hợp
--   đồng nào) — studio bật / tắt ở tab Giao khách của album, MẶC ĐỊNH BẬT.
--   Album thuộc hợp đồng thì theo cột của hợp đồng, cột này bỏ qua.
-- • album_collages: bộ layout khách đang ghép (ảnh nào nằm khung nào, chữ gì,
--   khổ gì). GIỮ 1 NGÀY kể từ lần lưu cuối (`expires_at`); trong thời gian đó
--   khách mở lại sửa tiếp được, kể cả trên máy khác (xác minh SĐT lại). Chỉ là
--   JSON nhỏ (vài KB): ảnh vẫn là ảnh studio đã giao, tham chiếu bằng id ảnh —
--   không có byte ảnh nào nằm ở đây, khách cũng không đưa được ảnh ngoài vào.
--   Hết hạn thì route máy chủ tự xoá ở lượt đọc/ghi của album đó, và cron
--   /api/cron/cleanup-proofs dọn toàn bộ mỗi ngày.
--
-- Khách ghi qua service role trong /api/album/[slug]/collage sau khi xác minh
-- SĐT khách / cô dâu / chú rể của hợp đồng (cùng vé với chọn ảnh in) — không
-- cấp policy ghi nào cho anon / authenticated. Chủ album (và admin) đọc được.
--
-- • profiles.collage_brand: cài đặt ghép ảnh của STUDIO (mọi album): ký tên
--   studio trên ảnh ghép (tắt / tên / logo, góc nào), slide cuối "Xem cả album"
--   (trang studio / album / tắt), khoá màu ảnh (khách không đổi bộ lọc màu).
--   Chủ studio tự sửa → cấp quyền UPDATE đúng cột này (bảng profiles chỉ cho
--   sửa từng cột — xem c1_profiles_column_grants.sql).
-- • album_collage_events: thống kê cho studio — mỗi lượt khách tạo bộ ghép,
--   tải ảnh, tạo video (kèm mẫu đã dùng). Ghi qua service role trong API.
--
-- Bản web chịu được lúc CHƯA chạy file này: thiếu cột / bảng thì album giao
-- khách đơn giản không hiện phần ghép layout.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent).
-- ============================================================================

do $$
declare missing text[] := '{}';
begin
  if to_regclass('public.albums') is null then missing := missing || 'albums'; end if;
  if to_regclass('public.studio_contracts') is null then missing := missing || 'studio_contracts'; end if;
  if array_length(missing, 1) > 0 then
    raise exception
      'Thiếu bảng nền: %. Hãy chạy supabase/setup-all.sql trước.',
      array_to_string(missing, ', ');
  end if;
end $$;

alter table public.studio_contracts
  add column if not exists collage_enabled boolean not null default true;

alter table public.albums
  add column if not exists collage_enabled boolean not null default true;

create index if not exists album_collages_album_idx on public.album_collages (album_id, updated_at desc);

create index if not exists album_collages_expires_idx on public.album_collages (expires_at);

-- ── Cài đặt ghép ảnh của studio ────────────────────────────────────────────
alter table public.profiles
  add column if not exists collage_brand jsonb not null default '{}'::jsonb;

create index if not exists album_collage_events_album_idx on public.album_collage_events (album_id, created_at desc);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/gioi_han_tan_suat.sql — Giới hạn tần suất bền không cần Upstash: bộ đếm chống dò mật khẩu album / SĐT trong Postgres
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists rate_limit_hits_window_idx on public.rate_limit_hits (window_start);

-- Tăng bộ đếm của `p_key` và trả về số lượt trong cửa sổ hiện tại. Cửa sổ đã
-- hết hạn thì bắt đầu lại từ 1 — cùng ngữ nghĩa INCR + EXPIRE NX của Upstash.
-- Cả hai vế SET đọc giá trị CŨ của dòng nên luôn nhất quán; ON CONFLICT khoá
-- đúng một dòng nên các lượt gọi đồng thời không đếm sót.
create or replace function public.rate_limit_hit(p_key text, p_window_seconds int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hits int;
  v_win  interval := make_interval(secs => greatest(coalesce(p_window_seconds, 60), 1));
begin
  insert into public.rate_limit_hits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits         = case when r.window_start <= now() - v_win then 1 else r.hits + 1 end,
        window_start = case when r.window_start <= now() - v_win then now() else r.window_start end
  returning hits into v_hits;

  if random() < 0.02 then
    delete from public.rate_limit_hits where window_start < now() - interval '1 day';
  end if;

  return v_hits;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/he_thong_van_hanh.sql — Sức khoẻ hệ thống: nhật ký lượt chạy cron / SQL lúc deploy, lỗi máy chủ gộp theo ngày, dung lượng database & storage (chỉ service-role)
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists system_runs_kind_name_idx on public.system_runs (kind, name, started_at desc);

create index if not exists system_errors_last_seen_idx on public.system_errors (last_seen desc);

-- Ghi một lỗi: cộng dồn vào dòng (chữ ký, hôm nay) trong MỘT câu, rồi báo lại
-- { count, is_new }. is_new = dòng vừa được TẠO và 7 ngày trước đó không có
-- dòng nào cùng chữ ký — tức là lỗi admin chưa từng được nhắc.
-- Cắt chuỗi ngay tại đây: hàm là hàng rào cuối, không tin độ dài app gửi.
create or replace function public.log_system_error(
  p_signature text,
  p_source    text,
  p_message   text,
  p_path      text default null,
  p_sample    jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day   date := (now() at time zone 'utc')::date;
  v_sig   text := left(coalesce(p_signature, ''), 64);
  v_count integer;
  v_new   boolean;
begin
  if v_sig = '' then
    return jsonb_build_object('count', 0, 'is_new', false);
  end if;

  insert into public.system_errors as e (signature, day, source, message, path, sample)
  values (
    v_sig,
    v_day,
    case when p_source = 'client' then 'client' else 'server' end,
    left(coalesce(p_message, ''), 500),
    left(split_part(coalesce(p_path, ''), '?', 1), 300),
    case when p_sample is null or length(p_sample::text) > 2000 then null else p_sample end
  )
  on conflict (signature, day) do update
    set count     = e.count + 1,
        last_seen = now()
  returning e.count into v_count;

  v_new := v_count = 1 and not exists (
    select 1 from public.system_errors o
    where o.signature = v_sig and o.day < v_day and o.day >= v_day - 7
  );

  -- Dọn dần ở ~2% lượt gọi — không cần cron riêng cho bảng lỗi.
  if random() < 0.02 then
    delete from public.system_errors where day < v_day - 30;
  end if;

  return jsonb_build_object('count', v_count, 'is_new', v_new);
end;
$$;

-- Lượt GẦN NHẤT của từng (kind, name), kèm mốc lượt TỐT gần nhất, và mốc lượt
-- chạy đầu tiên còn lưu (để việc chưa từng chạy không đỏ ngay ngày đầu cài).
-- Một lần gọi là đủ cho cả trang Sức khoẻ lẫn luật "quá hạn".
create or replace function public.system_run_state()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'first_run_at', (select min(started_at) from public.system_runs where kind = 'cron'),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(t))
      from (
        select distinct on (r.kind, r.name)
          r.kind, r.name, r.ok, r.detail, r.duration_ms, r.started_at,
          (select max(o.started_at) from public.system_runs o
            where o.kind = r.kind and o.name = r.name and o.ok) as last_ok_at
        from public.system_runs r
        order by r.kind, r.name, r.started_at desc, r.id desc
      ) t
    ), '[]'::jsonb)
  );
$$;

-- Dung lượng: database, ~15 bảng lớn nhất (mọi schema) (số dòng là ƯỚC LƯỢNG của
-- pg_class.reltuples — không đếm thật, đếm thật trên bảng lớn là tốn), và từng
-- bucket Storage. Project không có schema storage thì trả mảng rỗng, không lỗi.
create or replace function public.system_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_buckets jsonb := '[]'::jsonb;
  v_tables  jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v_tables
  from (
    -- MỌI schema chứ không chỉ public: thủ phạm làm đầy database trên gói Free
    -- hay nằm ở bảng nhật ký của chính Supabase (auth.audit_log_entries,
    -- cron.job_run_details, net._http_response…) — chỉ nhìn public thì không
    -- bao giờ thấy. Bảng ngoài public hiện kèm tên schema.
    select case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end as name,
           pg_total_relation_size(c.oid) as bytes,
           greatest(c.reltuples, 0)::bigint as rows
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'm')
      and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
      and n.nspname not like 'pg_temp%'
    order by pg_total_relation_size(c.oid) desc
    limit 15
  ) t;

  if to_regclass('storage.objects') is not null then
    begin
      execute $q$
        select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
        from (
          select bucket_id as bucket,
                 count(*) as objects,
                 coalesce(sum(case when metadata->>'size' ~ '^[0-9]+$' then (metadata->>'size')::bigint else 0 end), 0) as bytes
          from storage.objects
          group by bucket_id
          order by 3 desc
        ) b
      $q$ into v_buckets;
    exception when others then
      v_buckets := '[]'::jsonb; -- storage đổi cấu trúc thì vẫn trả phần còn lại
    end;
  end if;

  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'tables', v_tables,
    'buckets', v_buckets,
    'storage_bytes', coalesce((select sum((x->>'bytes')::bigint) from jsonb_array_elements(v_buckets) x), 0)
  );
end;
$$;

-- Giữ bảng nhỏ. Lượt chạy: bỏ dòng quá 60 ngày NHƯNG giữ lượt gần nhất và lượt
-- tốt gần nhất của từng việc — scripts/chay-sql.mjs dựa vào dòng 'sql' tốt gần
-- nhất để biết gói SQL đã chạy chưa, mất nó là lần deploy sau chạy lại cả gói.
create or replace function public.prune_system_logs()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_runs integer;
  v_errs integer;
  v_n    integer;
  v_more integer := 0;
begin
  delete from public.system_runs r
  where r.started_at < now() - interval '60 days'
    and exists (
      select 1 from public.system_runs n
      where n.kind = r.kind and n.name = r.name
        and (n.started_at, n.id) > (r.started_at, r.id)
        and (n.ok or not r.ok)
    );
  get diagnostics v_runs = row_count;

  delete from public.system_errors where day < (now() at time zone 'utc')::date - 30;
  get diagnostics v_errs = row_count;

  -- Mốc "đã xử lý" cũ hơn mọi lỗi còn giữ (30 ngày) thì hết tác dụng.
  if to_regclass('public.system_error_resolved') is not null then
    delete from public.system_error_resolved where resolved_at < now() - interval '30 days';
  end if;

  -- Thông báo studio ĐÃ ĐỌC quá 180 ngày: không màn nào hiện lại (chuông chỉ
  -- lấy vài chục cái mới nhất) mà bảng cứ dài mãi. Chưa đọc thì giữ nguyên.
  begin
    delete from public.studio_notifications
    where read and not coalesce(important, false) and created_at < now() - interval '180 days';
    get diagnostics v_n = row_count;
    v_more := v_more + v_n;
  exception when others then null;
  end;

  -- Nhật ký nội bộ của Supabase — không ai đọc, tự phình không giới hạn và
  -- tính vào trần 500 MB. Mỗi khối bọc riêng: extension chưa bật hoặc không đủ
  -- quyền thì bỏ qua, không làm hỏng phần dọn ở trên.
  if to_regclass('cron.job_run_details') is not null then
    begin
      execute $q$delete from cron.job_run_details where end_time < now() - interval '7 days'$q$;
      get diagnostics v_n = row_count;
      v_more := v_more + v_n;
    exception when others then null;
    end;
  end if;
  if to_regclass('net._http_response') is not null then
    begin
      execute $q$delete from net._http_response where created < now() - interval '1 day'$q$;
      get diagnostics v_n = row_count;
      v_more := v_more + v_n;
    exception when others then null;
    end;
  end if;
  if to_regclass('auth.audit_log_entries') is not null then
    begin
      execute $q$delete from auth.audit_log_entries where created_at < now() - interval '30 days'$q$;
      get diagnostics v_n = row_count;
      v_more := v_more + v_n;
    exception when others then null;
    end;
  end if;

  return v_runs + v_errs + v_more;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/luu_luong.sql — Lưu lượng theo ngày: ước tính egress Supabase do app tự đếm + số liệu Vercel (workflow Đo lưu lượng), chỉ service-role
-- ══════════════════════════════════════════════════════════════════════════

-- Cộng dồn byte + số lượt (bộ đếm của app gọi mỗi khi xả). Chặn số âm / quá lớn
-- (một lượt xả không thể hơn 10 GB) để dòng bẩn không làm hỏng cả tháng.
create or replace function public.usage_add(
  p_day date, p_source text, p_metric text, p_bytes bigint, p_requests bigint
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_bytes is null or p_bytes < 0 or p_bytes > 10737418240 then return; end if;
  if p_requests is null or p_requests < 0 or p_requests > 10000000 then return; end if;
  if p_source not in ('supabase-may-chu', 'supabase-trinh-duyet') then return; end if;
  insert into public.system_usage (day, source, metric, quantity, unit, requests)
  values (p_day, p_source, coalesce(p_metric, 'egress'), p_bytes, 'byte', p_requests)
  on conflict (day, source, metric) do update
    set quantity = public.system_usage.quantity + excluded.quantity,
        requests = public.system_usage.requests + excluded.requests,
        updated_at = now();
  -- Giữ ~4 tháng: dọn thưa (khoảng 1% lượt gọi) cho rẻ.
  if random() < 0.01 then
    delete from public.system_usage where day < (current_date - 120);
  end if;
end;
$$;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/chup_theo_khung_gio.sql — Chụp theo khung giờ (mini-session): đợt chụp, khoá khung UNIQUE, giữ chỗ chờ cọc, tự sinh lịch làm việc (chạy SAU referral_deposit và studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists studio_mini_sessions_owner_idx
  on public.studio_mini_sessions (owner_id, session_date);

create index if not exists studio_mini_slots_booking_idx
  on public.studio_mini_slots (booking_id) where booking_id is not null;

create index if not exists studio_mini_slots_hold_idx
  on public.studio_mini_slots (hold_expires_at) where hold_expires_at is not null;

-- Yêu cầu đặt lịch nhớ khung của mình: để màn "Đặt lịch khách" gắn nhãn, và để
-- khách chuyển cọc muộn (khoá đã nhả) còn biết đường lấy lại khung.
alter table public.studio_bookings add column if not exists slot_session_id uuid
  references public.studio_mini_sessions (id) on delete set null;

alter table public.studio_bookings add column if not exists slot_start_min integer;

-- ── Hàm phụ ─────────────────────────────────────────────────────────────────
-- 545 → '09:05' — đúng dạng studio_appointments.start_time đang lưu.
create or replace function public.mini_hhmm(m integer)
returns text language sql immutable set search_path = public as $$
  select lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0');
$$;

-- start có phải một khung THẬT của đợt không.
create or replace function public.mini_slot_valid(s public.studio_mini_sessions, p_start integer)
returns boolean language sql immutable set search_path = public as $$
  select p_start is not null
     and p_start >= s.start_min
     and p_start + s.slot_minutes <= s.end_min
     and (p_start - s.start_min) % (s.slot_minutes + s.gap_minutes) = 0;
$$;

-- ── Khoá ↔ Lịch làm việc (nơi DUY NHẤT đồng bộ) ─────────────────────────────
-- security definer: trigger chạy theo người gây ra lệnh (vd nhân viên xác nhận
-- cọc ở màn Đặt lịch) — người đó không có quyền ghi bảng khoá.
create or replace function public.mini_slot_sync_appt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s public.studio_mini_sessions;
  v_title text;
  v_note text;
begin
  if tg_op = 'DELETE' then
    if old.appointment_id is not null then
      delete from public.studio_appointments where id = old.appointment_id;
    end if;
    return old;
  end if;

  select * into s from public.studio_mini_sessions where id = new.session_id;
  if not found then return new; end if;
  v_title := 'Khung giờ' || case when coalesce(s.title, '') <> '' then ' · ' || s.title else '' end
             || case when coalesce(new.customer_name, '') <> '' then ' — ' || new.customer_name else '' end
             || case when new.hold_expires_at is not null then ' (chờ cọc)' else '' end;
  v_note := nullif(concat_ws(E'\n',
              case when new.hold_expires_at is not null then 'Đang giữ chỗ chờ khách chuyển cọc.' end,
              nullif(new.note, '')), '');

  if tg_op = 'INSERT' then
    insert into public.studio_appointments
      (owner_id, kind, title, appt_date, start_time, end_time, duration_min,
       location, client_name, client_phone, note, client_visible)
    values
      (new.owner_id, 'shoot', v_title, s.session_date, public.mini_hhmm(new.start_min),
       public.mini_hhmm(new.start_min + s.slot_minutes), s.slot_minutes,
       s.location, nullif(new.customer_name, ''), nullif(new.customer_phone, ''), v_note, false)
    returning id into new.appointment_id;
    return new;
  end if;

  -- UPDATE: hết giữ chỗ / đổi tên, SĐT, ghi chú → sửa đúng dòng lịch đó.
  if new.appointment_id is not null then
    update public.studio_appointments
       set title = v_title, note = v_note,
           client_name = nullif(new.customer_name, ''),
           client_phone = nullif(new.customer_phone, ''),
           updated_at = now()
     where id = new.appointment_id;
  end if;
  return new;
end;
$$;

drop trigger if exists mini_slot_appt_ins on public.studio_mini_slots;

create trigger mini_slot_appt_ins
  before insert on public.studio_mini_slots
  for each row execute function public.mini_slot_sync_appt();

drop trigger if exists mini_slot_appt_upd on public.studio_mini_slots;

create trigger mini_slot_appt_upd
  after update of hold_expires_at, customer_name, customer_phone, note on public.studio_mini_slots
  for each row execute function public.mini_slot_sync_appt();

drop trigger if exists mini_slot_appt_del on public.studio_mini_slots;

create trigger mini_slot_appt_del
  after delete on public.studio_mini_slots
  for each row execute function public.mini_slot_sync_appt();

-- ── Sửa đợt đã có người đặt ─────────────────────────────────────────────────
-- Đổi ngày / giờ bắt đầu / độ dài khung / nghỉ giữa khung khi đã có khách là
-- bỏ rơi khách đó (họ đặt 09:00, lưới mới không còn 09:00). Chặn ở DB để mọi
-- đường ghi đều chịu. Rút ngắn giờ kết thúc chỉ được khi không cắt mất ai.
create or replace function public.mini_session_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if (new.session_date, new.start_min, new.slot_minutes, new.gap_minutes)
       is distinct from (old.session_date, old.start_min, old.slot_minutes, old.gap_minutes)
     and exists (select 1 from public.studio_mini_slots k
                 where k.session_id = old.id
                   and (k.hold_expires_at is null or k.hold_expires_at > now())) then
    raise exception 'mini_session_has_bookings: đợt đã có khách đặt, không đổi được ngày / giờ / độ dài khung'
      using errcode = 'P0001';
  end if;
  if new.end_min is distinct from old.end_min
     and exists (select 1 from public.studio_mini_slots k
                 where k.session_id = old.id
                   and (k.hold_expires_at is null or k.hold_expires_at > now())
                   and k.start_min + new.slot_minutes > new.end_min) then
    raise exception 'mini_session_has_bookings: giờ kết thúc mới cắt mất khung đã có khách đặt'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists mini_session_guard on public.studio_mini_sessions;

create trigger mini_session_guard
  before update on public.studio_mini_sessions
  for each row execute function public.mini_session_guard();

-- Đổi tên đợt / địa điểm → các dòng lịch của đợt đổi theo.
create or replace function public.mini_session_touch_appts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.studio_appointments a
     set location = new.location, updated_at = now()
    from public.studio_mini_slots k
   where k.session_id = new.id and a.id = k.appointment_id;
  -- Chạm vào khoá để trigger dựng lại tiêu đề (có tên đợt).
  update public.studio_mini_slots set note = note where session_id = new.id;
  return null;
end;
$$;

drop trigger if exists mini_session_touch_appts on public.studio_mini_sessions;

create trigger mini_session_touch_appts
  after update of title, location on public.studio_mini_sessions
  for each row execute function public.mini_session_touch_appts();

-- ── Nhả khung hết hạn giữ ───────────────────────────────────────────────────
-- p_session null = mọi đợt. Yêu cầu đặt lịch được GIỮ LẠI (vẫn là một khách để
-- gọi lại) nhưng ghi rõ đã hết hạn, kẻo studio tưởng khách còn giữ khung.
create or replace function public.mini_release_expired(p_session uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_n integer;
begin
  with gone as (
    delete from public.studio_mini_slots k
     where k.hold_expires_at is not null and k.hold_expires_at <= now()
       and (p_session is null or k.session_id = p_session)
    returning k.booking_id
  )
  select array_agg(booking_id) filter (where booking_id is not null), count(*)
    into v_ids, v_n from gone;
  if v_ids is not null then
    update public.studio_bookings b
       set note = concat_ws(E'\n', '⏱ Hết hạn giữ chỗ — khung giờ đã mở lại cho khách khác.', nullif(b.note, ''))
     where b.id = any (v_ids) and b.deposit_status = 'awaiting';
  end if;
  return coalesce(v_n, 0);
end;
$$;

-- ── Đặt một khung (nguyên tử) ───────────────────────────────────────────────
-- Khoá dòng đợt (for update) → các lượt đặt của cùng một đợt xếp hàng; ràng
-- buộc UNIQUE vẫn là chốt cuối. Trả jsonb { status: ok | taken | not_found |
-- closed | past | invalid_slot, … }.
--   p_manual      studio đặt tay: không tạo yêu cầu, không giữ chỗ, bỏ qua
--                 "đợt đã đóng / đã qua".
--   p_deposit_*   null → không thu cọc (studio chưa khai tài khoản nhận tiền).
--   Giá và cọc đọc từ ĐỢT, không nhận từ người gọi.
create or replace function public.mini_book_slot(
  p_session uuid, p_start integer, p_name text, p_phone text, p_note text,
  p_manual boolean default false,
  p_deposit_code text default null, p_deposit_token text default null,
  p_hold_minutes integer default 30
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.studio_mini_sessions;
  v_now timestamp := now() at time zone 'Asia/Ho_Chi_Minh';
  v_deposit integer := 0;
  v_hold timestamptz;
  v_booking uuid;
  v_slot uuid;
  v_range text;
begin
  select * into s from public.studio_mini_sessions where id = p_session for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if not public.mini_slot_valid(s, p_start) then return jsonb_build_object('status', 'invalid_slot'); end if;
  if not p_manual then
    if not s.is_open then return jsonb_build_object('status', 'closed'); end if;
    if s.session_date < v_now::date
       or (s.session_date = v_now::date
           and p_start <= extract(hour from v_now)::int * 60 + extract(minute from v_now)::int) then
      return jsonb_build_object('status', 'past');
    end if;
    if s.deposit > 0 and p_deposit_code is not null and p_deposit_token is not null then
      v_deposit := case when s.price > 0 then least(s.deposit, s.price) else s.deposit end;
      v_hold := now() + make_interval(mins => greatest(1, least(coalesce(p_hold_minutes, 30), 1440)));
    end if;
  end if;

  perform public.mini_release_expired(s.id);
  v_range := public.mini_hhmm(p_start) || '–' || public.mini_hhmm(p_start + s.slot_minutes);

  begin
    if not p_manual then
      insert into public.studio_bookings
        (owner_id, name, phone, service, preferred_date, note, package_name, package_price,
         deposit_amount, deposit_status, deposit_code, deposit_token, slot_session_id, slot_start_min)
      values
        (s.owner_id, left(btrim(p_name), 120), left(btrim(p_phone), 30),
         left('Khung giờ ' || v_range || case when s.title <> '' then ' · ' || s.title else '' end, 200),
         s.session_date, nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
         nullif(left(s.title, 160), ''), nullif(s.price, 0),
         nullif(v_deposit, 0), case when v_deposit > 0 then 'awaiting' else 'none' end,
         case when v_deposit > 0 then p_deposit_code end,
         case when v_deposit > 0 then p_deposit_token end,
         s.id, p_start)
      returning id into v_booking;
    end if;
    insert into public.studio_mini_slots
      (session_id, owner_id, start_min, booking_id, customer_name, customer_phone, note, hold_expires_at, source)
    values
      (s.id, s.owner_id, p_start, v_booking, left(btrim(p_name), 120), left(btrim(p_phone), 30),
       nullif(left(btrim(coalesce(p_note, '')), 1000), ''), v_hold,
       case when p_manual then 'manual' else 'online' end)
    returning id into v_slot;
  exception when unique_violation then
    -- Khối begin…exception là một savepoint: yêu cầu vừa chèn cũng được gỡ.
    return jsonb_build_object('status', 'taken');
  end;

  return jsonb_build_object(
    'status', 'ok', 'slot_id', v_slot, 'booking_id', v_booking, 'owner_id', s.owner_id,
    'deposit_amount', v_deposit, 'hold_expires_at', v_hold,
    'title', s.title, 'session_date', s.session_date, 'range', v_range);
end;
$$;

-- ── Yêu cầu đặt lịch đổi → khoá đổi theo ────────────────────────────────────
-- Mọi đường đổi cọc (khách gửi biên lai, studio xác nhận ở màn Đặt lịch, SePay)
-- đều UPDATE studio_bookings, nên bắt ở đây là đủ, không phải sửa từng đường.
create or replace function public.mini_booking_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s public.studio_mini_sessions;
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if new.slot_session_id is null or new.slot_start_min is null then return null; end if;

  -- Studio từ chối yêu cầu → nhả khung.
  if new.status = 'declined' and old.status is distinct from 'declined' then
    delete from public.studio_mini_slots where booking_id = new.id;
    return null;
  end if;

  if (new.name, new.phone) is distinct from (old.name, old.phone) then
    update public.studio_mini_slots
       set customer_name = new.name, customer_phone = new.phone
     where booking_id = new.id;
  end if;

  if new.deposit_status in ('paid', 'confirmed')
     and old.deposit_status is distinct from new.deposit_status then
    -- Dừng đồng hồ giữ chỗ.
    update public.studio_mini_slots set hold_expires_at = null
     where booking_id = new.id and hold_expires_at is not null;
    if not exists (select 1 from public.studio_mini_slots where booking_id = new.id)
       and new.status not in ('declined', 'archived') then
      -- Chuyển cọc MUỘN, khoá đã nhả: còn trống thì lấy lại, không thì báo studio.
      select * into s from public.studio_mini_sessions where id = new.slot_session_id and owner_id = new.owner_id;
      if found and s.session_date >= v_today and public.mini_slot_valid(s, new.slot_start_min) then
        perform public.mini_release_expired(s.id);
        begin
          insert into public.studio_mini_slots
            (session_id, owner_id, start_min, booking_id, customer_name, customer_phone, note, source)
          values (s.id, s.owner_id, new.slot_start_min, new.id, new.name, new.phone, null, 'online');
        exception when unique_violation then
          insert into public.studio_notifications (owner_id, contract_id, kind, message)
          values (new.owner_id, null, 'payment',
                  left(coalesce(nullif(new.name, ''), 'Khách') || ' chuyển cọc sau khi hết hạn giữ chỗ — khung '
                       || public.mini_hhmm(new.slot_start_min) || ' (' || s.title || ') đã có khách khác. Liên hệ khách để xếp khung khác hoặc hoàn cọc.', 400));
        end;
      end if;
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists mini_booking_sync on public.studio_bookings;

create trigger mini_booking_sync
  after update of deposit_status, status, name, phone on public.studio_bookings
  for each row execute function public.mini_booking_sync();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dung_thu_va_het_han.sql — Dùng thử & hết hạn gói: tài khoản đã mua gói không dùng thử được nữa; cron hạ mọi gói hết hạn về free; hạn mức album coi gói hết hạn là free (chạy SAU han_muc_album_may_chu, atomic_redemptions)
-- ══════════════════════════════════════════════════════════════════════════

-- ════════════════════════════════════════════════════════════════════════════
-- DÙNG THỬ & HẾT HẠN GÓI
--
-- Hai lỗi, cùng một gốc: gói của tài khoản chỉ được "nhìn" lúc người dùng mở
-- /dashboard.
--
--  1) Tài khoản ĐÃ MUA gói vẫn bấm được "Dùng thử". start_free_trial chỉ chặn
--     khi gói trả phí CÒN HẠN — gói đã hết hạn (và bị layout hạ về free, xoá
--     luôn plan_cycle) thì không còn dấu vết nào cho biết họ từng trả tiền.
--     → Cột mới `paid_plan_at`: mốc LẦN ĐẦU tài khoản được gán gói tháng/năm.
--       Một trigger tự ghi nó ở MỌI lối nâng gói (admin gán, xác nhận chuyển
--       khoản, mã giảm giá 100%) nên không lối nào quên được. Cả hai hàm dùng
--       thử (start_free_trial, redeem_discount_trial) đều trả 'already_paid'.
--
--  2) Dùng thử hết hạn mà KHÔNG bị hạ gói. Việc hạ gói chỉ chạy trong
--     dashboard/layout.tsx — người không mở dashboard (chỉ dùng app desktop,
--     chỉ để khách xem album…) giữ nguyên plan + các cột quyền cũ
--     (monthly_album_limit, can_zip, can_notes, can_galleries) mãi mãi, và
--     trigger enforce_album_quota / trang album khách đọc thẳng các cột đó.
--     → Hàm downgrade_expired_plans() hạ MỌI gói đã hết hạn, gọi bằng cron
--       hằng ngày (/api/cron/plan-expiry).
--     → enforce_album_quota tự coi gói hết hạn là free, kể cả trước khi cron
--       kịp chạy.
--
-- Chạy lại nhiều lần an toàn.
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1) Dấu "đã từng mua gói" ────────────────────────────────────────────────
alter table public.profiles add column if not exists paid_plan_at timestamptz;

-- Điền cho dữ liệu cũ: đang ở gói tháng/năm, hoặc có yêu cầu nâng cấp đã nhận tiền.
update public.profiles
   set paid_plan_at = now()
 where paid_plan_at is null
   and plan_cycle in ('month', 'year');

do $$
begin
  if to_regclass('public.upgrade_requests') is not null
     and exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'upgrade_requests'
                   and column_name = 'payment_status') then
    execute $q$
      update public.profiles p
         set paid_plan_at = coalesce(r.first_paid, now())
        from (select user_id, min(coalesce(reviewed_at, created_at)) as first_paid
                from public.upgrade_requests
               where payment_status = 'paid'
               group by user_id) r
       where r.user_id = p.id and p.paid_plan_at is null
    $q$;
  end if;
end $$;

create or replace function public.mark_paid_plan()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.plan_cycle in ('month', 'year') and new.plan is distinct from 'free'
     and new.paid_plan_at is null then
    new.paid_plan_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_mark_paid_plan on public.profiles;

create trigger profiles_mark_paid_plan
  before insert or update of plan, plan_cycle on public.profiles
  for each row execute function public.mark_paid_plan();

-- ── 2) Dùng thử: chặn tài khoản đã mua gói ─────────────────────────────────
-- Trả về 'ok' | 'already_used' | 'already_paid'.
create or replace function public.start_free_trial(
  p_user_id        uuid,
  p_expires        timestamptz,
  p_plan           text,
  p_album_limit    integer,
  p_can_zip        boolean,
  p_can_notes      boolean,
  p_can_galleries  boolean,
  p_watermark_pro  boolean
) returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.profiles where id = p_user_id for update;

  if exists (select 1 from public.profiles where id = p_user_id and trial_used_at is not null) then
    return 'already_used';
  end if;
  -- Đã từng mua gói (còn hạn hay hết hạn đều vậy) → không dùng thử nữa.
  if exists (
    select 1 from public.profiles
    where id = p_user_id
      and (paid_plan_at is not null or plan_cycle in ('month', 'year'))
  ) then
    return 'already_paid';
  end if;

  update public.profiles set
    plan               = p_plan,
    monthly_album_limit = p_album_limit,
    can_zip            = p_can_zip,
    can_notes          = p_can_notes,
    can_galleries      = p_can_galleries,
    can_watermark_pro  = p_watermark_pro,
    plan_cycle         = 'trial',
    plan_expires_at    = p_expires,
    trial_used_at      = now()
  where id = p_user_id;

  insert into public.discount_redemptions (code, user_id)
  values ('TRIAL_' || upper(p_plan), p_user_id)
  on conflict (code, user_id) do nothing;
  return 'ok';
end;
$$;

-- Mã giảm giá dạng "dùng thử tức thì". Trả về
-- 'ok' | 'invalid' | 'expired' | 'used_up' | 'already_used' | 'already_paid'.
create or replace function public.redeem_discount_trial(
  p_code           text,
  p_user_id        uuid,
  p_expires        timestamptz,
  p_plan           text,
  p_album_limit    integer,
  p_can_zip        boolean,
  p_can_notes      boolean,
  p_can_galleries  boolean,
  p_watermark_pro  boolean
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.discount_codes;
begin
  perform 1 from public.profiles where id = p_user_id for update;
  select * into v_row from public.discount_codes where code = p_code for update;

  if not found or not v_row.active or coalesce(v_row.trial_days, 0) <= 0 then
    return 'invalid';
  end if;
  if v_row.expires_at is not null and v_row.expires_at < now() then
    return 'expired';
  end if;
  if v_row.max_uses is not null and coalesce(v_row.used_count, 0) >= v_row.max_uses then
    return 'used_up';
  end if;
  if exists (select 1 from public.profiles where id = p_user_id and trial_used_at is not null) then
    return 'already_used';
  end if;
  if exists (select 1 from public.discount_redemptions where code = p_code and user_id = p_user_id) then
    return 'already_used';
  end if;
  if exists (
    select 1 from public.profiles
    where id = p_user_id
      and (paid_plan_at is not null or plan_cycle in ('month', 'year'))
  ) then
    return 'already_paid';
  end if;

  update public.profiles set
    plan               = p_plan,
    monthly_album_limit = p_album_limit,
    can_zip            = p_can_zip,
    can_notes          = p_can_notes,
    can_galleries      = p_can_galleries,
    can_watermark_pro  = p_watermark_pro,
    plan_cycle         = 'trial',
    plan_expires_at    = p_expires,
    trial_used_at      = now()
  where id = p_user_id;

  insert into public.discount_redemptions (code, user_id) values (p_code, p_user_id);
  update public.discount_codes set used_count = coalesce(used_count, 0) + 1 where code = p_code;
  return 'ok';
end;
$$;

-- ── 3) Hạ MỌI gói đã hết hạn về free ───────────────────────────────────────
-- Cột quyền cũ lấy đúng giá trị của gói free trong src/lib/plans.ts
-- (PLAN_LIMITS.free). Dùng thử hết hạn được đánh dấu plan_cycle =
-- 'trial_expired' để dashboard còn hiện được băng "dùng thử đã kết thúc" một
-- lần (layout xoá dấu đó sau khi hiện). Trả về số tài khoản đã hạ.
create or replace function public.downgrade_expired_plans()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.profiles set
    plan                = 'free',
    monthly_album_limit = 5,
    can_zip             = false,
    can_notes           = false,
    can_galleries       = false,
    can_watermark_pro   = false,
    plan_cycle          = case when plan_cycle = 'trial' then 'trial_expired' else null end,
    plan_expires_at     = null
  where coalesce(role, '') <> 'admin'
    and coalesce(plan, 'free') <> 'free'
    and plan_expires_at is not null
    and plan_expires_at < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ── 4) Hạn mức album: gói hết hạn = free, kể cả trước khi cron chạy ─────────
-- Giữ nguyên mọi luật của bản trong han_muc_album_may_chu.sql, chỉ thêm nhánh
-- "đã hết hạn".
create or replace function public.enforce_album_quota()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim     integer;
  isadm   boolean;
  cangal  boolean;
  expired boolean;
  used    integer;
begin
  -- Album do máy chủ tạo (service-role) — quyền đã chốt ở tầng ứng dụng.
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  select monthly_album_limit, (role = 'admin'), can_galleries,
         (coalesce(plan, 'free') <> 'free' and plan_expires_at is not null and plan_expires_at < now())
    into lim, isadm, cangal, expired
    from public.profiles where id = new.owner_id;

  -- Gói đã hết hạn mà chưa kịp hạ → dùng hạn mức gói free.
  if coalesce(expired, false) and not coalesce(isadm, false) then
    lim := 5;
    cangal := false;
  end if;

  if coalesce(new.is_gallery, false) then
    -- Only admins / permitted accounts may create delivery galleries.
    if not (coalesce(isadm, false) or coalesce(cangal, false)) then
      raise exception 'Tài khoản chưa được cấp quyền tạo gallery khách.'
        using errcode = 'P0001';
    end if;
    return new; -- galleries don't use the selection quota
  end if;
  if coalesce(isadm, false) then return new; end if;
  if lim is null then return new; end if;

  select count(*) into used
    from public.album_creations
    where user_id = new.owner_id
      and created_at >= date_trunc('month', now());

  if used >= lim then
    raise exception 'Đã đạt giới hạn % album trong tháng này.', lim
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Hạ ngay những tài khoản đã quá hạn từ trước.
select public.downgrade_expired_plans();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/be_may_anh.sql — Bé Máy Ảnh: thú ảo trong dashboard — điểm danh & nhiệm vụ hằng ngày (chỉ cần profiles)
-- ══════════════════════════════════════════════════════════════════════════

-- Đọc toàn bộ lượt nhận của một người, mới nhất trước.
create index if not exists pet_claims_user_day_idx on public.pet_claims (user_id, day desc);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ma_so_mo_hop_dong.sql — Mã số mở hợp đồng cho khách không dùng điện thoại (chỉ cần studio_contracts)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- MÃ SỐ MỞ HỢP ĐỒNG — cho khách KHÔNG dùng điện thoại
--
-- Trang hợp đồng / trang riêng của khách (/c/<token>, /portal/<token>) lấy SĐT
-- khách làm mật khẩu. Khách không có (hoặc không muốn đưa) SĐT thì studio đặt
-- một MÃ SỐ ở đây; khách gõ mã đó vào đúng ô nhập SĐT để mở. Có cả hai thì
-- nhập cái nào cũng mở được.
--
-- Chỉ lưu chữ số (app tự bỏ ký tự khác). Chỉ cần bảng studio_contracts có từ
-- schema nền. Chạy lại an toàn.
-- ============================================================================

alter table public.studio_contracts
  add column if not exists client_passcode text;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ma_so_khong_trung.sql — Mã hợp đồng / báo giá không trùng: bộ đếm nguyên tử theo studio + tháng (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

create or replace function public.next_studio_code(p_owner uuid, p_prefix text, p_kind text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max  integer := 0;
  v_next integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_studio_member(p_owner) then
    raise exception 'không có quyền với studio này' using errcode = '42501';
  end if;
  if p_prefix is null or p_prefix !~ '^[A-Z]{2}-[0-9]{2}-[0-9]{4}-$' then
    raise exception 'tiền tố mã không hợp lệ' using errcode = '22023';
  end if;

  -- Số lớn nhất đang có (phần đuôi chỉ toàn chữ số, tối đa 9 chữ số).
  if p_kind = 'contract' then
    select coalesce(max(substr(code, length(p_prefix) + 1)::integer), 0) into v_max
      from public.studio_contracts
     where owner_id = p_owner and code like p_prefix || '%'
       and substr(code, length(p_prefix) + 1) ~ '^[0-9]{1,9}$';
  elsif p_kind = 'quote' then
    select coalesce(max(substr(code, length(p_prefix) + 1)::integer), 0) into v_max
      from public.studio_quotes
     where owner_id = p_owner and code like p_prefix || '%'
       and substr(code, length(p_prefix) + 1) ~ '^[0-9]{1,9}$';
  else
    raise exception 'loại mã không hợp lệ' using errcode = '22023';
  end if;

  insert into public.studio_code_seq as s (owner_id, prefix, last)
  values (p_owner, p_prefix, v_max + 1)
  on conflict (owner_id, prefix)
    do update set last = greatest(s.last, v_max) + 1
  returning last into v_next;
  return v_next;
end;
$$;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select public.next_studio_code('<owner uuid>', 'HD-11-2026-', 'contract');


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/hop_dong_cap_nhat_theo_con.sql — Sửa hạng mục / đợt thanh toán / khoản thu thì hợp đồng cha đổi updated_at — desktop tải lại PDF (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Sửa hạng mục / đợt thanh toán / khoản thu → hợp đồng "vừa cập nhật"
-- (chạy SAU schema.sql)
--
-- Bản in hợp đồng (PDF/Word mà mstudo desktop lưu về máy) gồm cả hạng mục, kế
-- hoạch thanh toán và các khoản đã thu. Desktop chỉ tải lại khi updated_at của
-- hợp đồng đổi — mà sửa bảng con thì updated_at đứng im, nên file trên máy cứ
-- giữ bản cũ. Cổng khách cũng hiện "Cập nhật lúc…" sai vì cùng lý do.
--
-- Chạm updated_at của hợp đồng cha mỗi khi bảng con đổi. Điều kiện
-- `updated_at is distinct from now()` (now() cố định trong một giao dịch): chèn
-- 20 hạng mục một lượt cũng chỉ ghi hợp đồng cha MỘT lần.
-- ─────────────────────────────────────────────────────────────────────────

create or replace function public.touch_contract_from_child()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := coalesce(
    case when tg_op = 'DELETE' then null else new.contract_id end,
    case when tg_op = 'INSERT' then null else old.contract_id end
  );
begin
  if v_id is not null then
    update public.studio_contracts
       set updated_at = now()
     where id = v_id and updated_at is distinct from now();
  end if;
  return null;
end;
$$;

drop trigger if exists touch_contract on public.contract_items;

create trigger touch_contract
  after insert or update or delete on public.contract_items
  for each row execute function public.touch_contract_from_child();

drop trigger if exists touch_contract on public.contract_payments;

create trigger touch_contract
  after insert or update or delete on public.contract_payments
  for each row execute function public.touch_contract_from_child();

drop trigger if exists touch_contract on public.contract_payment_plan;

create trigger touch_contract
  after insert or update or delete on public.contract_payment_plan
  for each row execute function public.touch_contract_from_child();


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_ra_soat_11_2026.sql — Rà soát bảo mật 11/2026: crew_available/crew_shift_plan chỉ đọc của studio mình; chặn tự sửa subdomain/custom_domain qua REST (chạy SAU crew_timesheet, crew_schedule)
-- ══════════════════════════════════════════════════════════════════════════

create or replace function public.sites_guard_domain()
returns trigger
language plpgsql
as $$
begin
  -- Chỉ chặn lượt gọi từ trình duyệt (JWT người dùng / anon). Service role
  -- (route máy chủ) và chạy SQL trực tiếp không có role này nên đi qua.
  -- coalesce: is_admin() là NULL khi không có phiên — `not NULL` làm if bỏ qua.
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and not coalesce(public.is_admin(), false) then
    if tg_op = 'INSERT' then
      new.subdomain := null;
      new.custom_domain := null;
      new.custom_domain_verified := false;
    else
      new.subdomain := old.subdomain;
      new.custom_domain := old.custom_domain;
      new.custom_domain_verified := old.custom_domain_verified;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists sites_guard_domain on public.sites;

create trigger sites_guard_domain
  before insert or update on public.sites
  for each row execute function public.sites_guard_domain();

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select policyname, qual from pg_policies
--  where tablename in ('crew_available', 'crew_shift_plan');
-- select tgname from pg_trigger where tgname = 'sites_guard_domain';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tim_theo_chu.sql — Tìm ảnh theo số BIB / chữ trên ảnh (album sự kiện)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- TÌM ẢNH THEO SỐ BIB / CHỮ TRÊN ẢNH (album sự kiện: giải chạy, hội thao…)
--
-- Studio bấm "Quét chữ" ở trang album → TRÌNH DUYỆT STUDIO đọc chữ trên từng
-- ảnh (OCR, @/lib/photo-text-browser) rồi gửi lên đúng danh sách TỪ KHOÁ đã
-- chuẩn hoá. Máy chủ không chạy OCR, không tốn CPU Vercel. Khách gõ "1234" là
-- ra những tấm có số áo 1234.
--
-- Chỉ là HAI CỘT trên photos, không phải bảng mới:
--   • text_tokens     — từ khoá đã chuẩn hoá (IN HOA, bỏ dấu). Rỗng = quét rồi
--                       mà không thấy chữ nào.
--   • text_scanned_at — dấu "đã quét". Phải có riêng vì ảnh không có chữ cũng
--                       là đã quét (cùng lý do với faces_scanned_at).
--
-- Album không bao giờ được quét chữ thì hai cột này để trống: không tốn gì.
-- Chạy trong Supabase SQL Editor. An toàn khi chạy lại.
-- ============================================================================

alter table public.photos
  add column if not exists text_tokens text[] not null default '{}';

alter table public.photos
  add column if not exists text_scanned_at timestamptz;

-- Khách tìm: photos.album_id = ? AND text_tokens @> '{1234}'. Chỉ mục ĐẦY ĐỦ,
-- không phải chỉ mục một phần (where text_tokens <> '{}'): Postgres không tự
-- suy ra "@> '{1234}'" kéo theo "mảng khác rỗng", nên chỉ mục một phần sẽ không
-- bao giờ được dùng. Mảng rỗng gần như không chiếm chỗ trong GIN.
create index if not exists photos_text_tokens_gin
  on public.photos using gin (text_tokens);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/yeu_cau_sua_anh.sql — Yêu cầu sửa ảnh: khách khoanh chỗ cần sửa, studio sửa, khách duyệt trước/sau
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dong_bo_album_gom.sql — Gom các lần đồng bộ lại album của hợp đồng từ MStudo Desktop: đánh dấu còn nợ đồng bộ, máy chủ trả bù sau vài phút (chỉ cần studio_contracts)
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_may_studio.sql — Album từ máy studio (MStudo Desktop 1.4): máy chính + Cloudflare Tunnel, bản đồ ảnh trên máy, cài đặt đồng bộ Drive / định dạng tên thư mục (chạy SAU schema.sql, desktop_devices)
-- ══════════════════════════════════════════════════════════════════════════

alter table public.studio_local drop constraint if exists studio_local_link_mode_chk;

alter table public.studio_local add constraint studio_local_link_mode_chk check (link_mode in ('drive', 'local'));

create unique index if not exists studio_local_hostname_key on public.studio_local (hostname) where hostname is not null;

alter table public.contract_local drop constraint if exists contract_local_link_mode_chk;

alter table public.contract_local add constraint contract_local_link_mode_chk check (link_mode is null or link_mode in ('drive', 'local'));

create index if not exists contract_local_owner_idx on public.contract_local (owner_id);

alter table public.album_local drop constraint if exists album_local_fallback_chk;

alter table public.album_local add constraint album_local_fallback_chk check (fallback in ('drive', 'thumb'));

create index if not exists album_local_owner_idx on public.album_local (owner_id);

-- Đăng dần (desktop 1.4.6): ảnh xong tới đâu lên album tới đó; `pending` = số ảnh
-- app còn đang chuẩn bị, `pending_at` = lúc báo — trang khách hiện "đang tải thêm
-- N ảnh" và tự nạp ảnh mới. Báo cũ quá 15 phút (app tắt giữa chừng) thì bỏ qua.
alter table public.album_local add column if not exists pending integer not null default 0;

alter table public.album_local add column if not exists pending_at timestamptz;

create index if not exists local_thumb_folders_orphan_idx on public.local_thumb_folders (checked_at nulls first) where contract_id is null;

create index if not exists local_thumb_albums_album_idx on public.local_thumb_albums (album_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/may_studio_trang_thai.sql — Tình trạng máy studio trên web + báo chủ studio khi máy chủ ảnh tắt quá lâu (MStudo Desktop 1.4.9, chạy SAU album_may_studio)
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/khoa_chon_anh.sql — Khoá lựa chọn ảnh sau khi khách chốt gửi studio + yêu cầu chọn thêm (chạy SAU album_selection_done)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- KHOÁ LỰA CHỌN sau khi khách chốt gửi studio + YÊU CẦU CHỌN THÊM.
--
-- VÌ SAO
-- Link album chọn ảnh thường được khách gửi cho cả nhà (cô dâu, chú rể, mẹ…).
-- Trước đây khách bấm "Đã chọn xong" rồi mà ai cầm link vẫn bỏ chọn / chọn
-- thêm được — studio đang lọc ảnh theo danh sách 80 tấm thì danh sách âm thầm
-- thành 76. Giờ bấm chốt là KHOÁ: trang khách chỉ còn xem, route ghi lựa chọn
-- từ chối mọi thay đổi. Muốn chọn thêm thì khách gửi "yêu cầu chọn thêm", studio
-- bấm "Mở lại cho khách chọn" (cột về NULL) — khách chọn tiếp rồi chốt lại.
--
-- CỘT
--   selection_locked_at         lúc khoá (lần khách chốt gần nhất). NULL = mở.
--   selection_more_requested_at lúc khách xin chọn thêm. NULL = không có yêu cầu.
--   selection_more_note         lời nhắn kèm yêu cầu (tuỳ chọn).
--
-- Tách khỏi selection_done_at (album_selection_done.sql): cột đó là "đã từng
-- chốt" để xếp Thư viện album, giữ nguyên ý nghĩa. Album đã chốt TRƯỚC khi chạy
-- migration này có selection_locked_at NULL ⇒ vẫn mở như cũ, không ai bị khoá
-- bất ngờ; chỉ lần chốt kế tiếp mới khoá.
--
-- AN TOÀN KHI CHẠY LẠI: chỉ thêm cột, không đụng dữ liệu cũ. Code cũ không đọc
-- các cột này nên vẫn chạy bình thường trên database mới.
-- ============================================================================

alter table public.albums add column if not exists selection_locked_at timestamptz;

alter table public.albums add column if not exists selection_more_requested_at timestamptz;

alter table public.albums add column if not exists selection_more_note text;

comment on column public.albums.selection_locked_at is
  'Khách chốt lựa chọn gửi studio ⇒ trang chọn ảnh khoá. NULL = khách còn chọn được.';

comment on column public.albums.selection_more_requested_at is
  'Khách đã chốt nhưng xin studio mở lại để chọn thêm. NULL = không có yêu cầu đang chờ.';

comment on column public.albums.selection_more_note is
  'Lời nhắn khách gửi kèm yêu cầu chọn thêm.';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_theo_su_kien.sql — Thêm album cho sự kiện khác trong cùng hợp đồng (đính hôn + đám cưới = hai album)
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists contract_albums_album_idx on public.contract_albums (album_id);

create index if not exists contract_albums_owner_idx on public.contract_albums (owner_id);


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tha_tim_album_giao.sql — Khách thả tim ở album giao khách: lưu về studio, hiện ở tab Khách chọn
-- ══════════════════════════════════════════════════════════════════════════

create index if not exists album_hearts_photo_idx on public.album_hearts (photo_id);

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/link_anh_goc_album.sql — Link thư mục ảnh gốc studio tự dán cho album (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- LINK ẢNH GỐC CỦA ALBUM — studio tự dán ở Cài đặt album.
--
-- Nút "Tải ảnh gốc" trên trang khách mở thư mục nguồn của album. Album lấy ảnh
-- thẳng từ máy studio thì thư mục nguồn chỉ có ảnh thu nhỏ, nên không có gì để
-- khách tải cả loạt. Có link này thì nút mở đúng thư mục studio đã dán.
--
-- Chạy trên Supabase SQL Editor. An toàn khi chạy lại (idempotent). Chưa chạy thì
-- trang khách vẫn như cũ, chỉ ô "Link ảnh gốc" chưa lưu được.
-- ============================================================================
alter table public.albums add column if not exists original_url text;

notify pgrst, 'reload schema';


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bo_mat_khau_hop_dong.sql — Bỏ / bật lại mật khẩu SĐT của trang khách khi hợp đồng hoàn thành (chỉ cần studio_contracts)
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/phan_quyen_vai_tro_hop_dong.sql — Phân quyền theo vai trò cho hợp đồng: staff chỉ hợp đồng được giao, quản lý chi nhánh chỉ chi nhánh mình, kế toán chỉ đọc, chỉ chủ studio huỷ / hoàn tiền, tài khoản bị khoá mất quyền (chạy CUỐI)
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- PHÂN QUYỀN THEO VAI TRÒ CHO HỢP ĐỒNG — ĐƯA LUẬT CỦA API XUỐNG DATABASE
--
-- VẤN ĐỀ
--   Vai trò (manager / branch_manager / staff / accountant) và chi nhánh chỉ
--   được kiểm trong route API và trang server. Policy RLS của cả họ hợp đồng thì
--   chỉ hỏi `public.is_studio_member(owner_id)` — "có phải người của studio này
--   không" — nên MỌI thành viên làm được MỌI thứ trên dữ liệu studio.
--
--   Trình duyệt có anon key + JWT của người dùng, nên gọi thẳng PostgREST là
--   lách được hết các chốt ở API:
--     • nhân viên / kế toán / quản lý chi nhánh đọc được mọi hợp đồng, mọi khoản thu;
--     • đặt status = 'cancelled' (huỷ / hoàn tiền là việc riêng của chủ studio —
--       xem src/app/api/studio/contracts/[id]/cancel/route.ts);
--     • chèn khoản thu vào bất kỳ hợp đồng nào;
--     • quản lý chi nhánh đọc / ghi hợp đồng của cơ sở khác.
--   Và is_studio_member không nhìn profiles.is_active: tài khoản đã bị khoá vẫn
--   giữ nguyên quyền với database.
--
-- LUẬT (khớp src/lib/studio-roles.ts + các trang / route đang chạy)
--
--   vai trò          đọc hợp đồng                     ghi hợp đồng & bảng con
--   ───────────────  ───────────────────────────────  ─────────────────────────────
--   chủ / admin      toàn studio                      toàn studio (cả huỷ, hoàn tiền)
--   manager          toàn studio                      toàn studio, TRỪ huỷ / hoàn tiền
--   branch_manager   branch_id = chi nhánh của mình   như cột đọc, TRỪ huỷ / hoàn tiền
--   staff            assigned_to = mình (+ hợp đồng   assigned_to = mình, TRỪ huỷ /
--                    có hạng mục hậu kỳ giao cho mình) hoàn tiền
--   accountant       toàn studio (màn Thu chi cần)    KHÔNG — chỉ đánh dấu đã trả lương
--                                                      (contract_crew.paid / paid_at)
--
--   Quản lý chi nhánh CHƯA được gán chi nhánh thì không thấy hợp đồng nào
--   (fail-closed, cùng tinh thần forcedBranchScope).
--
-- HIỆU NĂNG
--   Mọi điều kiện về "người đang gọi" đi qua hàm `stable security definer` bọc
--   trong `(select …)`: Postgres tính MỘT lần mỗi câu lệnh (initPlan) chứ không
--   gọi lại cho từng dòng — cùng cách tang_toc_thu_vien_album.sql đã làm.
--
-- VÌ SAO VIẾT TỪNG POLICY RA, KHÔNG DÙNG KHỐI do $$ … $$
--   build-setup-all.mjs xếp khối do $$ vào PHẦN 2, còn `create policy` vào PHẦN 3.
--   Khối do $$ của rls_thanh_vien_hop_dong.sql vì thế bị chính các policy
--   chỉ-chủ-studio của schema.sql ở PHẦN 3 ghi đè trên project mới. Câu lệnh
--   trần thì nằm đúng PHẦN 3, và file này đứng CUỐI ORDER nên thắng.
--
-- Chạy SAU mọi migration tạo bảng hợp đồng (contract_cancel_reschedule,
-- contract_addenda, studio_vouchers…). An toàn khi chạy lại.
-- ============================================================================


-- ── 1) Thành viên studio phải còn ĐANG HOẠT ĐỘNG ─────────────────────────────
-- Người gọi bị khoá → hết quyền. Nhân viên mà CHỦ studio bị khoá → cũng hết
-- (requireStudio đã từ chối cả hai trường hợp; database giờ nói cùng một câu).
create or replace function public.is_studio_member(target uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select
    exists (
      select 1 from public.profiles me
      where me.id = auth.uid()
        and me.is_active
        and (
          target = me.id
          or (me.studio_owner_id = target
              and exists (select 1 from public.profiles o where o.id = target and o.is_active))
        )
    )
    or public.is_admin();
$$;

-- ── 2) Hàm "người đang gọi là ai" — dùng dạng (select …) trong policy ────────

-- Trả id CHỦ studio mà người gọi được hành động với một năng lực `cap`, hoặc
-- NULL nếu không có năng lực đó (NULL so sánh với owner_id luôn ra false).
--   'member'     mọi thành viên đang hoạt động (kể cả chủ)
--   'owner'      chính chủ studio (không phải nhân viên)
--   'all_read'   đọc toàn studio: chủ, manager, accountant
--   'all_write'  ghi toàn studio: chủ, manager
--   'branch'     branch_manager — phải so thêm branch_id với studio_my_branch()
--   'assigned'   staff — phải so thêm assigned_to với auth.uid()
--   'accountant' kế toán
-- Vai trò lạ / để trống được coi là 'staff' — đúng như requireStudio
-- (`me.studio_role || "staff"`), và là mức hẹp nhất.
create or replace function public.studio_scope_owner(cap text)
returns uuid language sql stable security definer set search_path = public as $$
  select case
           when cap = 'member'
             or (cap = 'owner'      and m.role = 'owner')
             or (cap = 'all_read'   and m.role in ('owner', 'manager', 'accountant'))
             or (cap = 'all_write'  and m.role in ('owner', 'manager'))
             or (cap = 'branch'     and m.role = 'branch_manager')
             or (cap = 'assigned'   and m.role = 'staff')
             or (cap = 'accountant' and m.role = 'accountant')
           then m.owner_id
         end
  from (
    select coalesce(me.studio_owner_id, me.id) as owner_id,
           case
             when me.studio_owner_id is null then 'owner'
             when me.studio_role in ('manager', 'branch_manager', 'accountant') then me.studio_role
             else 'staff'
           end as role
    from public.profiles me
    where me.id = auth.uid()
      and me.is_active
      and (me.studio_owner_id is null
           or exists (select 1 from public.profiles o where o.id = me.studio_owner_id and o.is_active))
  ) m;
$$;

-- Chi nhánh của chính người đang đăng nhập (chỉ có nghĩa với branch_manager).
create or replace function public.studio_my_branch()
returns uuid language sql stable security definer set search_path = public as $$
  select studio_branch_id from public.profiles where id = auth.uid();
$$;

-- Hợp đồng có hạng mục hậu kỳ (contract_products) giao cho CHÍNH nhân viên này.
-- Cổng /staff hiện hàng đợi hậu kỳ theo contract_products.assigned_to, và người
-- chỉnh ảnh thường KHÔNG phải người phụ trách hợp đồng — thiếu dòng này thì
-- việc được giao biến mất khỏi hàng đợi của họ. Chỉ mở ĐỌC, không mở ghi.
-- security definer → đọc contract_products không qua RLS, nên không vòng lặp
-- policy studio_contracts ↔ contract_products.
create or replace function public.studio_my_product_contracts()
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct p.contract_id), '{}'::uuid[])
  from public.contract_products p
  join public.studio_contracts c on c.id = p.contract_id
  where p.assigned_to = auth.uid()
    and c.owner_id = public.studio_scope_owner('assigned');
$$;

-- ── 3) Số thứ tự mã hợp đồng không phụ thuộc RLS ────────────────────────────
-- nextContractCode() đếm hợp đồng đã có trong tháng để ra HD-MM-YYYY-NNN. Nhân
-- viên / quản lý chi nhánh giờ chỉ THẤY một phần hợp đồng, đếm qua RLS sẽ ra số
-- nhỏ hơn thật và cấp trùng mã. Hàm này đếm toàn studio nhưng chỉ trả một con số.
create or replace function public.contract_code_count(p_owner uuid, p_prefix text)
returns bigint language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_studio_member(p_owner) then
    raise exception 'không có quyền với studio này' using errcode = '42501';
  end if;
  return (select count(*) from public.studio_contracts
          where owner_id = p_owner and code like p_prefix || '%');
end;
$$;

-- ── 4) Huỷ hợp đồng: chỉ chủ studio ──────────────────────────────────────────
-- Policy không thấy được giá trị CŨ của dòng nên không phân biệt được "đang huỷ"
-- với "sửa ghi chú của hợp đồng đã huỷ" — việc đó cần trigger. Máy chủ
-- (service role, auth.uid() NULL) đi qua: route huỷ đã tự kiểm vai trò.
create or replace function public.guard_contract_cancel()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.status = 'cancelled'
     and (tg_op = 'INSERT' or old.status is distinct from 'cancelled')
     -- coalesce: studio_scope_owner('owner') là NULL với nhân viên, và
     -- `not (false or NULL)` là NULL — if bỏ qua, hàng rào thủng im lặng.
     and not coalesce(public.is_admin() or new.owner_id = public.studio_scope_owner('owner'), false) then
    raise exception 'contract_cancel_owner_only: chỉ chủ studio được huỷ hợp đồng'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_contract_cancel on public.studio_contracts;

create trigger guard_contract_cancel
  before insert or update of status on public.studio_contracts
  for each row execute function public.guard_contract_cancel();

-- ── 5) Kế toán chỉ được đánh dấu đã trả lương ───────────────────────────────
-- Màn Bảng lương (PayrollView) cập nhật contract_crew.paid / paid_at ngay từ
-- trình duyệt. Policy cho kế toán UPDATE, trigger này giữ cho UPDATE đó không
-- đụng được cột nào khác (lương, vai trò, SĐT…). AFTER để thấy dòng cuối cùng,
-- kể cả cột sinh tự động phone_digits.
create or replace function public.guard_contract_crew_accountant()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null
     and public.studio_scope_owner('accountant') is not null
     and not public.is_admin()
     and (to_jsonb(new) - 'paid' - 'paid_at') is distinct from (to_jsonb(old) - 'paid' - 'paid_at') then
    raise exception 'payroll_paid_only: kế toán chỉ được đánh dấu đã trả lương'
      using errcode = '42501';
  end if;
  return null;
end;
$$;

drop trigger if exists guard_contract_crew_accountant on public.contract_crew;

create trigger guard_contract_crew_accountant
  after update on public.contract_crew
  for each row execute function public.guard_contract_crew_accountant();

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- Mỗi bảng phải có `…_member_read` + `…_member_write` (contract_reschedules,
-- contract_addenda chỉ có read), và KHÔNG còn `…_owner_all`:
--
--   select tablename, policyname, cmd from pg_policies
--   where schemaname = 'public'
--     and (tablename like 'contract\_%' or tablename in ('studio_contracts','studio_crew'))
--   order by tablename, policyname;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_ra_soat_12_2026.sql — Rà soát bảo mật 12/2026: album hợp đồng phải cùng chủ, khoản chi theo vai trò, ghim album đúng gói, chốt quyền sửa cột profiles (chạy CUỐI)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Rà soát bảo mật 12/2026 (chạy SAU phan_quyen_vai_tro_hop_dong,
-- chup_theo_khung_gio, studio_branches). An toàn khi chạy lại.
--
-- 1) profiles: chốt lại quyền sửa theo CỘT nếu database này chưa từng chạy
--    c1_profiles_column_grants.sql (thiếu nó, tài khoản thường tự đặt được
--    role = 'admin').
-- 2) studio_contracts: album gắn vào hợp đồng phải là album của CHÍNH studio đó.
-- 3) studio_expenses: theo vai trò như hợp đồng, thôi mở cho mọi nhân viên.
-- 4) albums.gallery_pinned: gói miễn phí / Basic không tự ghim được lên trang chủ.
-- 5) mini_booking_sync: chỉ lấy đợt chụp của chính studio nhận yêu cầu.
-- 6) Trần dung lượng cho hai kho ảnh công khai.
-- ─────────────────────────────────────────────────────────────────────────

-- ── 1) Quyền sửa cột trên profiles ──────────────────────────────────────────
-- Đã khoá rồi thì KHÔNG đụng vào (revoke cả bảng sẽ xoá luôn quyền từng cột).
-- Danh sách = gộp mọi `grant update (…) on public.profiles` của các migration.
do $$
declare
  cols text;
begin
  if has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
     or has_column_privilege('anon', 'public.profiles', 'role', 'UPDATE') then
    select string_agg(quote_ident(a.attname), ', ') into cols
    from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass and a.attnum > 0 and not a.attisdropped
      and a.attname in (
        'full_name', 'monthly_revenue_target', 'pl_show_clauses', 'booking_token', 'calendar_token',
        'pl_phone', 'pl_facebook', 'pl_bank_holder', 'pl_bank_account', 'pl_bank_name', 'pl_bank_bin',
        'pl_bg', 'pl_text', 'pl_accent', 'pl_logo_url', 'studio_logo_url', 'studio_brand_name',
        'pl_hidden_lists', 'pl_list_labels', 'auto_client_emails', 'books_closed_until',
        'cancel_early_days', 'cancel_early_refund_pct', 'cancel_late_refund_pct', 'contract_deposit_percent',
        'collage_brand', 'qr_note_date', 'qr_note_template', 'storage_months', 'quote_valid_days',
        'referral_reward', 'referral_discount', 'booking_deposit', 'studio_lat', 'studio_lng', 'studio_address'
      );
    execute 'revoke update on public.profiles from authenticated, anon';
    execute 'grant update (' || cols || ') on public.profiles to authenticated';
  end if;
end $$;

-- ── 2) Album của hợp đồng phải cùng chủ ─────────────────────────────────────
-- Máy chủ (service role) tin selection_album_id / gallery_album_id của hợp đồng
-- để đọc, đăng ảnh và chuyển hướng link khách. Không có hàng rào này thì một
-- studio gắn được album của studio khác vào hợp đồng mình. Chặn cả service role
-- (khôi phục dữ liệu từ app desktop ghi bằng service role).
-- Chỉ kiểm khi giá trị ĐỔI, để dòng cũ vẫn sửa được các cột khác.
create or replace function public.guard_contract_album_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.selection_album_id is not null
     and (tg_op = 'INSERT' or new.selection_album_id is distinct from old.selection_album_id or new.owner_id is distinct from old.owner_id)
     and exists (select 1 from public.albums a where a.id = new.selection_album_id and a.owner_id is distinct from new.owner_id) then
    raise exception 'contract_album_owner: album không thuộc studio này' using errcode = '42501';
  end if;
  if new.gallery_album_id is not null
     and (tg_op = 'INSERT' or new.gallery_album_id is distinct from old.gallery_album_id or new.owner_id is distinct from old.owner_id)
     and exists (select 1 from public.albums a where a.id = new.gallery_album_id and a.owner_id is distinct from new.owner_id) then
    raise exception 'contract_album_owner: album không thuộc studio này' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_contract_album_owner on public.studio_contracts;

create trigger guard_contract_album_owner
  before insert or update of selection_album_id, gallery_album_id, owner_id on public.studio_contracts
  for each row execute function public.guard_contract_album_owner();

-- ── 3) Khoản chi theo vai trò ───────────────────────────────────────────────
--   chủ / manager / kế toán  toàn studio (màn Thu chi)
--   quản lý chi nhánh        khoản của chi nhánh mình, hoặc của hợp đồng chi nhánh mình
--   nhân viên                khoản của hợp đồng được giao
-- Quản lý chi nhánh thêm khoản chi mà không ghi chi nhánh → tự điền chi nhánh
-- của họ (nếu không, chính họ không thấy lại được khoản vừa thêm).
create or replace function public.studio_expense_branch_default()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.branch_id is null and new.owner_id = public.studio_scope_owner('branch') then
    new.branch_id := public.studio_my_branch();
  end if;
  return new;
end;
$$;

drop trigger if exists studio_expense_branch_default on public.studio_expenses;

create trigger studio_expense_branch_default
  before insert on public.studio_expenses
  for each row execute function public.studio_expense_branch_default();

-- ── 4) Ghim album lên trang chủ: đúng gói mới được ──────────────────────────
-- Cùng luật với planAllowsPublicGallery (src/lib/plans.ts). Chỉ chặn lúc BẬT.
create or replace function public.albums_guard_pin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon')
     and coalesce(new.gallery_pinned, false)
     and (tg_op = 'INSERT' or not coalesce(old.gallery_pinned, false))
     and not coalesce(public.is_admin(), false)
     and not exists (
       select 1 from public.profiles p
       where p.id = new.owner_id
         and (p.role = 'admin'
              or (coalesce(p.plan, 'free') not in ('free', 'basic')
                  and (p.plan_expires_at is null or p.plan_expires_at >= now())))
     ) then
    new.gallery_pinned := false;
  end if;
  return new;
end;
$$;

drop trigger if exists albums_guard_pin on public.albums;

create trigger albums_guard_pin
  before insert or update of gallery_pinned on public.albums
  for each row execute function public.albums_guard_pin();

-- ── 5) Đồng bộ khung giờ: chỉ đợt chụp của chính studio ─────────────────────
-- Như bản ở chup_theo_khung_gio.sql, thêm `owner_id = new.owner_id`: trước đây
-- yêu cầu của studio này trỏ slot_session_id sang đợt của studio khác thì chiếm
-- được khung giờ của họ.
create or replace function public.mini_booking_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s public.studio_mini_sessions;
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if new.slot_session_id is null or new.slot_start_min is null then return null; end if;

  -- Studio từ chối yêu cầu → nhả khung.
  if new.status = 'declined' and old.status is distinct from 'declined' then
    delete from public.studio_mini_slots where booking_id = new.id;
    return null;
  end if;

  if (new.name, new.phone) is distinct from (old.name, old.phone) then
    update public.studio_mini_slots
       set customer_name = new.name, customer_phone = new.phone
     where booking_id = new.id;
  end if;

  if new.deposit_status in ('paid', 'confirmed')
     and old.deposit_status is distinct from new.deposit_status then
    -- Dừng đồng hồ giữ chỗ.
    update public.studio_mini_slots set hold_expires_at = null
     where booking_id = new.id and hold_expires_at is not null;
    if not exists (select 1 from public.studio_mini_slots where booking_id = new.id)
       and new.status not in ('declined', 'archived') then
      -- Chuyển cọc MUỘN, khoá đã nhả: còn trống thì lấy lại, không thì báo studio.
      select * into s from public.studio_mini_sessions where id = new.slot_session_id and owner_id = new.owner_id;
      if found and s.session_date >= v_today and public.mini_slot_valid(s, new.slot_start_min) then
        perform public.mini_release_expired(s.id);
        begin
          insert into public.studio_mini_slots
            (session_id, owner_id, start_min, booking_id, customer_name, customer_phone, note, source)
          values (s.id, s.owner_id, new.slot_start_min, new.id, new.name, new.phone, null, 'online');
        exception when unique_violation then
          insert into public.studio_notifications (owner_id, contract_id, kind, message)
          values (new.owner_id, null, 'payment',
                  left(coalesce(nullif(new.name, ''), 'Khách') || ' chuyển cọc sau khi hết hạn giữ chỗ — khung '
                       || public.mini_hhmm(new.slot_start_min) || ' (' || s.title || ') đã có khách khác. Liên hệ khách để xếp khung khác hoặc hoàn cọc.', 400));
        end;
      end if;
    end if;
  end if;
  return null;
end;
$$;

-- ── 6) Trần dung lượng cho kho ảnh công khai ────────────────────────────────
-- Bằng mức các route tải ảnh đang nhận; bucket đã có trần riêng thì giữ nguyên.
update storage.buckets set file_size_limit = 26214400 where id = 'logos' and file_size_limit is null;

update storage.buckets set file_size_limit = 12582912 where id = 'payment-proofs' and file_size_limit is null;

-- ── Kiểm tra sau khi chạy ───────────────────────────────────────────────────
-- select has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE'); -- phải ra false
-- select c.id from public.studio_contracts c join public.albums a
--   on a.id in (c.selection_album_id, c.gallery_album_id) where a.owner_id <> c.owner_id; -- phải trống


-- ══════════════════════════════════════════════════════════════════════════
-- PHẦN 3 — PHÂN QUYỀN, RLS & POLICY (chạy sau khi mọi bảng/cột đã có)
-- ══════════════════════════════════════════════════════════════════════════

-- ══════════════════════════════════════════════════════════════════════════
-- ▶ schema.sql — Nền: profiles, albums, hợp đồng, studio, site_settings, storage buckets
-- ══════════════════════════════════════════════════════════════════════════

-- Đọc qua service-role (trang share dùng createAdminClient). KHÔNG mở đọc công khai:
-- policy using(true) trước đây cho phép anon (bằng anon key) DUYỆT toàn bộ token
-- share của mọi studio. Thu hồi quyền đọc của anon/authenticated.
drop policy if exists album_shares_public_read on public.album_shares;

revoke select on public.album_shares from anon, authenticated;

-- profiles -------------------------------------------------------------------
drop policy if exists profiles_self_read on public.profiles;

create policy profiles_self_read on public.profiles
  for select using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_self_update on public.profiles;

create policy profiles_self_update on public.profiles
  for update using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_admin_all on public.profiles;

create policy profiles_admin_all on public.profiles
  for all using (public.is_admin()) with check (public.is_admin());

-- ── Chống leo thang đặc quyền (C1) ──────────────────────────────────────────
-- RLS chỉ lọc theo DÒNG, không theo CỘT. Nếu để authenticated có UPDATE toàn
-- bảng, một user có thể tự sửa role='admin' / plan / studio_owner_id trên chính
-- dòng của mình qua anon client. Vì vậy: thu hồi UPDATE toàn bảng rồi CHỈ cấp
-- lại các cột cấu hình an toàn. Mọi cột nhạy cảm (role, is_active, plan*,
-- studio_owner_id, studio_role, *_limit, can_*, trial_used_at, referred_by,
-- google_refresh_token) chỉ được sửa qua service-role ở API server.
revoke update on public.profiles from authenticated, anon;

grant update (
  full_name,
  monthly_revenue_target,
  pl_show_clauses,
  booking_token, calendar_token,
  pl_phone, pl_facebook,
  pl_bank_holder, pl_bank_account, pl_bank_name, pl_bank_bin,
  pl_bg, pl_text, pl_accent, pl_logo_url,
  studio_logo_url, studio_brand_name,
  pl_hidden_lists, pl_list_labels,
  auto_client_emails
) on public.profiles to authenticated;

-- albums ---------------------------------------------------------------------
-- Owners (and admins) manage their albums.
drop policy if exists albums_owner_all on public.albums;

create policy albums_owner_all on public.albums
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- album_sources & photos: tied to album ownership ---------------------------
drop policy if exists sources_owner_all on public.album_sources;

create policy sources_owner_all on public.album_sources
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists photos_owner_all on public.photos;

create policy photos_owner_all on public.photos
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

-- selections: owners read/update (notes); customer writes happen via the
-- service role through API routes, so no public insert policy is needed.
drop policy if exists selections_owner_rw on public.selections;

create policy selections_owner_rw on public.selections
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

-- dislikes: same shape as selections — owners read/delete, customer writes go
-- through the service role in the public API route.
drop policy if exists dislikes_owner_rw on public.dislikes;

create policy dislikes_owner_rw on public.dislikes
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

-- Public can read approved feedback (homepage / gallery); owner & admin manage.
drop policy if exists feedback_public_read on public.feedback;

create policy feedback_public_read on public.feedback
  for select using (
    approved
    or exists (select 1 from public.albums a where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists feedback_owner_manage on public.feedback;

create policy feedback_owner_manage on public.feedback
  for all using (
    exists (select 1 from public.albums a where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.albums a where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists site_settings_public_read on public.site_settings;

create policy site_settings_public_read on public.site_settings
  for select using (true);

drop policy if exists site_settings_admin_write on public.site_settings;

create policy site_settings_admin_write on public.site_settings
  for all using (public.is_admin()) with check (public.is_admin());

-- Only admins read/manage; customer inserts happen through the service role.
drop policy if exists bookings_admin_all on public.bookings;

create policy bookings_admin_all on public.bookings
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists upgrade_admin_all on public.upgrade_requests;

create policy upgrade_admin_all on public.upgrade_requests
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists album_creations_read on public.album_creations;

create policy album_creations_read on public.album_creations
  for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists filter_usages_read on public.filter_usages;

create policy filter_usages_read on public.filter_usages
  for select using (user_id = auth.uid() or public.is_admin());

-- Only admins read/manage directly; customers validate a code via the API (service role).
drop policy if exists discount_codes_admin on public.discount_codes;

create policy discount_codes_admin on public.discount_codes
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists discount_redemptions_read on public.discount_redemptions;

create policy discount_redemptions_read on public.discount_redemptions
  for select using (user_id = auth.uid() or public.is_admin());

-- Users read their own usage; admins read all. Inserts happen via the service
-- role through the /api/compress/use route, so no public insert policy needed.
drop policy if exists compress_usages_read on public.compress_usages;

create policy compress_usages_read on public.compress_usages
  for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists studio_contracts_owner_all on public.studio_contracts;

create policy studio_contracts_owner_all on public.studio_contracts
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- Child tables: gated on owning the parent contract.
drop policy if exists contract_items_owner_all on public.contract_items;

create policy contract_items_owner_all on public.contract_items
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists contract_crew_owner_all on public.contract_crew;

create policy contract_crew_owner_all on public.contract_crew
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists contract_edit_requests_owner_all on public.contract_edit_requests;

create policy contract_edit_requests_owner_all on public.contract_edit_requests
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists studio_crew_owner_all on public.studio_crew;

create policy studio_crew_owner_all on public.studio_crew
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists studio_events_owner_all on public.studio_events;

create policy studio_events_owner_all on public.studio_events
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists contract_products_owner_all on public.contract_products;

create policy contract_products_owner_all on public.contract_products
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists contract_quote_options_owner_all on public.contract_quote_options;

create policy contract_quote_options_owner_all on public.contract_quote_options
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists studio_packages_owner_all on public.studio_packages;

create policy studio_packages_owner_all on public.studio_packages
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists studio_pricelist_owner_all on public.studio_pricelist;

create policy studio_pricelist_owner_all on public.studio_pricelist
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists message_templates_owner_all on public.message_templates;

create policy message_templates_owner_all on public.message_templates
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- Owner/admin manage; public inserts go through the service role API.
drop policy if exists studio_bookings_owner_all on public.studio_bookings;

create policy studio_bookings_owner_all on public.studio_bookings
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists studio_equipment_owner_all on public.studio_equipment;

create policy studio_equipment_owner_all on public.studio_equipment
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists contract_equipment_owner_all on public.contract_equipment;

create policy contract_equipment_owner_all on public.contract_equipment
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists contract_payment_plan_owner_all on public.contract_payment_plan;

create policy contract_payment_plan_owner_all on public.contract_payment_plan
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists studio_notifications_owner_all on public.studio_notifications;

create policy studio_notifications_owner_all on public.studio_notifications
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists contract_tasks_owner_all on public.contract_tasks;

create policy contract_tasks_owner_all on public.contract_tasks
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

-- CHỈ ĐỌC DÒNG CỦA CHÍNH MÌNH. Policy cũ mở cho mọi tài khoản đã đăng nhập, từ
-- hồi bảng chỉ có (phone, date) = "ngày này thợ bận" — thứ thật sự ít nhạy cảm.
-- Bảng sau đó được mở rộng thêm `title` (tiêu đề hợp đồng, thường có tên khách)
-- và `owner_id`, nên cửa mở ấy thành ra để lộ lịch + khách của mọi studio cho
-- bất kỳ ai có tài khoản. Xem migrations/crew_unavailable_rls_rieng_tu.sql.
--
-- Dò trùng lịch LIÊN STUDIO không đi qua đây: nó dùng service role (api/crew,
-- api/crew-calendar/[token], api/studio/crew-schedule, api/studio/contract-crew).
-- Ghi cũng vậy, nên không cần policy insert/update/delete.
drop policy if exists crew_unavailable_read on public.crew_unavailable;

create policy crew_unavailable_read on public.crew_unavailable
  for select using (owner_id = auth.uid() or public.is_admin());

drop policy if exists crew_shift_plan_read on public.crew_shift_plan;

create policy crew_shift_plan_read on public.crew_shift_plan
  for select using (auth.role() = 'authenticated');

drop policy if exists contract_templates_owner_all on public.contract_templates;

create policy contract_templates_owner_all on public.contract_templates
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists contract_template_items_owner_all on public.contract_template_items;

create policy contract_template_items_owner_all on public.contract_template_items
  for all using (
    exists (select 1 from public.contract_templates t
            where t.id = template_id and (t.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.contract_templates t
            where t.id = template_id and (t.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists contract_client_proofs_owner on public.contract_client_proofs;

create policy contract_client_proofs_owner on public.contract_client_proofs
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and c.owner_id = auth.uid())
  );

drop policy if exists contract_payments_owner_all on public.contract_payments;

create policy contract_payments_owner_all on public.contract_payments
  for all using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists studio_expenses_owner_all on public.studio_expenses;

create policy studio_expenses_owner_all on public.studio_expenses
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists payment_proofs_read on storage.objects;

create policy payment_proofs_read on storage.objects
  for select to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_insert on storage.objects;

create policy payment_proofs_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_update on storage.objects;

create policy payment_proofs_update on storage.objects
  for update to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  ) with check (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_delete on storage.objects;

create policy payment_proofs_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

-- Owner-scoped tables: any studio member may access.
drop policy if exists studio_contracts_owner_all on public.studio_contracts;

create policy studio_contracts_owner_all on public.studio_contracts
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_crew_owner_all on public.studio_crew;

create policy studio_crew_owner_all on public.studio_crew
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_events_owner_all on public.studio_events;

create policy studio_events_owner_all on public.studio_events
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_expenses_owner_all on public.studio_expenses;

create policy studio_expenses_owner_all on public.studio_expenses
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_equipment_owner_all on public.studio_equipment;

create policy studio_equipment_owner_all on public.studio_equipment
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_bookings_owner_all on public.studio_bookings;

create policy studio_bookings_owner_all on public.studio_bookings
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_notifications_owner_all on public.studio_notifications;

create policy studio_notifications_owner_all on public.studio_notifications
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists contract_templates_owner_all on public.contract_templates;

create policy contract_templates_owner_all on public.contract_templates
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists message_templates_owner_all on public.message_templates;

create policy message_templates_owner_all on public.message_templates
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_packages_owner_all on public.studio_packages;

create policy studio_packages_owner_all on public.studio_packages
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_pricelist_owner_all on public.studio_pricelist;

create policy studio_pricelist_owner_all on public.studio_pricelist
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

drop policy if exists studio_services_owner_all on public.studio_services;

create policy studio_services_owner_all on public.studio_services
  for all using (public.is_studio_member(owner_id)) with check (public.is_studio_member(owner_id));

-- Template items: gated via parent template owner.
drop policy if exists contract_template_items_owner_all on public.contract_template_items;

create policy contract_template_items_owner_all on public.contract_template_items
  for all using (exists (select 1 from public.contract_templates t where t.id = template_id and public.is_studio_member(t.owner_id)))
  with check (exists (select 1 from public.contract_templates t where t.id = template_id and public.is_studio_member(t.owner_id)));

drop policy if exists sites_owner_all on public.sites;

create policy sites_owner_all on public.sites
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists site_blocks_owner_all on public.site_blocks;

create policy site_blocks_owner_all on public.site_blocks
  for all using (exists (select 1 from public.sites s where s.id = site_id and (s.owner_id = auth.uid() or public.is_admin())))
  with check (exists (select 1 from public.sites s where s.id = site_id and (s.owner_id = auth.uid() or public.is_admin())));

drop policy if exists album_designs_owner_all on public.album_designs;

create policy album_designs_owner_all on public.album_designs
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists studio_quotes_owner_all on public.studio_quotes;

create policy studio_quotes_owner_all on public.studio_quotes
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists quote_items_owner_all on public.quote_items;

create policy quote_items_owner_all on public.quote_items
  for all using (
    exists (select 1 from public.studio_quotes q
            where q.id = quote_id and (q.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_quotes q
            where q.id = quote_id and (q.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists quote_adjustments_owner_all on public.quote_adjustments;

create policy quote_adjustments_owner_all on public.quote_adjustments
  for all using (
    exists (select 1 from public.studio_quotes q
            where q.id = quote_id and (q.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.studio_quotes q
            where q.id = quote_id and (q.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists affiliate_codes_owner on public.affiliate_codes;

-- Chủ mã chỉ ĐỌC; mọi thao tác ghi đi qua service-role (RPC
-- get_or_create_affiliate_code, upgrade-activate). `for all` từng cho user tự
-- sửa `code` / bật lại `active` mà admin đã tắt.
create policy affiliate_codes_owner on public.affiliate_codes
  for select using (user_id = auth.uid());

drop policy if exists affiliate_codes_admin on public.affiliate_codes;

create policy affiliate_codes_admin on public.affiliate_codes
  for all using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));

drop policy if exists affiliate_commissions_owner on public.affiliate_commissions;

create policy affiliate_commissions_owner on public.affiliate_commissions
  for select using (referrer_id = auth.uid());

drop policy if exists affiliate_commissions_admin on public.affiliate_commissions;

create policy affiliate_commissions_admin on public.affiliate_commissions
  for all using (exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'));

drop policy if exists wedding_invitations_owner_all on public.wedding_invitations;

create policy wedding_invitations_owner_all on public.wedding_invitations
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists wedding_rsvps_owner_read on public.wedding_rsvps;

create policy wedding_rsvps_owner_read on public.wedding_rsvps
  for select using (exists (
    select 1 from public.wedding_invitations w
    where w.id = invitation_id and (w.owner_id = auth.uid() or public.is_admin())
  ));

-- Bucket PUBLIC + mọi thao tác ghi qua service-role / URL ký sẵn → không cần
-- policy nào. Policy SELECT chỉ mở thêm đường LIỆT KÊ toàn bucket, nên bỏ.
drop policy if exists wedding_photos_read on storage.objects;

drop policy if exists logos_read on storage.objects;

create policy logos_read on storage.objects
  for select to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_write on storage.objects;

create policy logos_write on storage.objects
  for insert to authenticated with check (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_update on storage.objects;

create policy logos_update on storage.objects
  for update to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  ) with check (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_delete on storage.objects;

create policy logos_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists story_pages_owner_all on public.story_pages;

create policy story_pages_owner_all on public.story_pages
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists story_wishes_owner_read on public.story_wishes;

create policy story_wishes_owner_read on public.story_wishes
  for select using (exists (
    select 1 from public.story_pages s
    where s.id = story_id and (s.owner_id = auth.uid() or public.is_admin())
  ));

drop policy if exists story_uploads_owner_read on public.story_uploads;

create policy story_uploads_owner_read on public.story_uploads
  for select using (exists (
    select 1 from public.story_pages s
    where s.id = story_id and (s.owner_id = auth.uid() or public.is_admin())
  ));

drop policy if exists desktop_devices_owner on public.desktop_devices;

create policy desktop_devices_owner on public.desktop_devices
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

revoke all on public.studio_drive from anon, authenticated;

revoke all on public.admin_drive from anon, authenticated;

revoke all on public.studio_zalo from anon, authenticated;

drop policy if exists zalo_messages_owner_read on public.zalo_messages;

create policy zalo_messages_owner_read on public.zalo_messages
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ wedding_invitations.sql — Thiệp cưới online
-- ══════════════════════════════════════════════════════════════════════════

-- Studio owner manages their own invitations from the dashboard. Public reads
-- (the guest-facing page) and client edits (via edit_token) go through the
-- service-role API, so no anon policy is needed here.
drop policy if exists wedding_invitations_owner_all on public.wedding_invitations;

create policy wedding_invitations_owner_all on public.wedding_invitations
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists wedding_rsvps_owner_read on public.wedding_rsvps;

create policy wedding_rsvps_owner_read on public.wedding_rsvps
  for select using (exists (
    select 1 from public.wedding_invitations w
    where w.id = invitation_id and (w.owner_id = auth.uid() or public.is_admin())
  ));

-- Bucket PUBLIC: khách xem ảnh bằng URL công khai, không cần policy SELECT nào.
-- Một policy SELECT chỉ mở thêm đường LIỆT KÊ toàn bucket → cố ý không có.
drop policy if exists wedding_photos_read on storage.objects;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ story_pages.sql — Trang Love Story
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists story_pages_owner_all on public.story_pages;

create policy story_pages_owner_all on public.story_pages
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists story_wishes_owner_read on public.story_wishes;

create policy story_wishes_owner_read on public.story_wishes
  for select using (exists (
    select 1 from public.story_pages s
    where s.id = story_id and (s.owner_id = auth.uid() or public.is_admin())
  ));

drop policy if exists story_uploads_owner_read on public.story_uploads;

create policy story_uploads_owner_read on public.story_uploads
  for select using (exists (
    select 1 from public.story_pages s
    where s.id = story_id and (s.owner_id = auth.uid() or public.is_admin())
  ));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/c1_profiles_column_grants.sql — Vá C1: chặn leo thang đặc quyền trên profiles
-- ══════════════════════════════════════════════════════════════════════════

-- ============================================================================
-- VÁ C1 — Chống leo thang đặc quyền trên bảng profiles
-- Chạy MỘT LẦN trên Supabase (SQL Editor). An toàn khi chạy lại (idempotent).
--
-- Vì sao cần: RLS chỉ lọc theo DÒNG chứ không theo CỘT. Nếu authenticated có
-- quyền UPDATE toàn bảng, một user có thể tự đặt role='admin' / đổi plan /
-- studio_owner_id… trên chính dòng của mình. Ta thu hồi UPDATE toàn bảng rồi
-- CHỈ cấp lại các cột cấu hình an toàn; mọi cột nhạy cảm chỉ sửa được qua
-- service-role ở API server.
-- ============================================================================

revoke update on public.profiles from authenticated, anon;

grant update (
  full_name,
  monthly_revenue_target,
  pl_show_clauses,
  booking_token, calendar_token,
  pl_phone, pl_facebook,
  pl_bank_holder, pl_bank_account, pl_bank_name, pl_bank_bin,
  pl_bg, pl_text, pl_accent, pl_logo_url,
  studio_logo_url, studio_brand_name,
  pl_hidden_lists, pl_list_labels,
  auto_client_emails
) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/admin_drive.sql — Vá bảo mật: tách refresh_token Drive của admin
-- ══════════════════════════════════════════════════════════════════════════

revoke all on public.admin_drive from anon, authenticated;

-- album_shares: đọc qua service-role, thu hồi quyền đọc của anon/authenticated.
drop policy if exists album_shares_public_read on public.album_shares;

revoke select on public.album_shares from anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/atomic_redemptions.sql — Chống race condition khi dùng mã giảm giá / bản dùng thử
-- ══════════════════════════════════════════════════════════════════════════

-- ── Quyền gọi: CHỈ service-role ─────────────────────────────────────────────
-- Cả bốn hàm nhận `p_user_id` / mã từ người gọi và chạy với quyền chủ hàm, mà
-- Supabase mặc định cấp EXECUTE cho anon + authenticated → ai cầm anon key cũng
-- gọi thẳng được qua /rest/v1/rpc (kích hoạt dùng thử cho tài khoản người khác,
-- đốt lượt mã giảm giá…). App chỉ gọi chúng từ API route bằng service-role sau
-- khi đã tự kiểm đăng nhập. Xem thêm migrations/bao_mat_quyen_rpc_storage.sql.
revoke all on function public.redeem_discount_trial(text, uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean) from public, anon, authenticated;

revoke all on function public.start_free_trial(uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean) from public, anon, authenticated;

revoke all on function public.consume_discount_code(text) from public, anon, authenticated;

revoke all on function public.get_or_create_affiliate_code(uuid, text) from public, anon, authenticated;

grant execute on function public.redeem_discount_trial(text, uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean) to service_role;

grant execute on function public.start_free_trial(uuid, timestamptz, text, integer, boolean, boolean, boolean, boolean) to service_role;

grant execute on function public.consume_discount_code(text) to service_role;

grant execute on function public.get_or_create_affiliate_code(uuid, text) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_designs.sql — Thiết kế Album
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists album_designs_owner_all on public.album_designs;

create policy album_designs_owner_all on public.album_designs
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_schedule.sql — Lịch thợ (phải chạy TRƯỚC crew_profile_show)
-- ══════════════════════════════════════════════════════════════════════════

-- Studio đã đăng nhập đọc được để xem lịch đội; ghi đi qua service role từ cổng
-- thợ (thợ không có tài khoản) — giống hệt cách crew_unavailable đang làm.
drop policy if exists crew_shift_plan_read on public.crew_shift_plan;

create policy crew_shift_plan_read on public.crew_shift_plan
  for select using (auth.role() = 'authenticated');


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_profile_show.sql — Hồ sơ thợ & thông tin show
-- ══════════════════════════════════════════════════════════════════════════

-- Đọc/ghi CHỈ qua service role (/api/crew, /api/crew-calendar). Cố ý KHÔNG có
-- policy nào: bảng giữ calendar_token — ai có token là tải được feed lịch của
-- thợ (tên khách, địa điểm). Policy cũ cho mọi tài khoản đăng nhập đọc cả bảng.
drop policy if exists crew_account_read on public.crew_account;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_unavailable_rls_rieng_tu.sql — Lịch thợ: chỉ đọc dòng của chính mình (SAU crew_schedule)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Lịch thợ: thôi cho MỌI tài khoản đọc toàn bảng
--
-- Policy cũ:
--     create policy crew_unavailable_read on public.crew_unavailable
--       for select using (auth.role() = 'authenticated');
--
-- Nó ra đời lúc bảng chỉ có (phone, date) — nghĩa là "ngày này thợ bận", và
-- đúng là nên cho studio nào cũng đọc: thợ freelance chạy nhiều studio, ai cũng
-- cần biết thợ kẹt ngày nào để khỏi đặt trùng. Comment trong schema ghi thẳng
-- lý do đó: "Low-sensitivity scheduling info → readable by any studio."
--
-- Nhưng crew_schedule.sql sau này MỞ RỘNG chính bảng ấy thêm `title` và
-- `owner_id`, mà policy thì không ai xem lại. `title` được ghi bằng
-- showLabel({ title: contract.title, ... }) ở src/app/api/studio/contract-crew
-- — tức TIÊU ĐỀ HỢP ĐỒNG, thường có tên khách. Cộng với owner_id (studio nào
-- đặt) và phone (số của thợ), bảng này thành ra để lộ cho BẤT KỲ tài khoản đã
-- đăng nhập nào: studio đối thủ đặt ai, ngày nào, mấy giờ, khách tên gì.
-- "Ít nhạy cảm" không còn đúng nữa.
--
-- Siết lại thành: chỉ đọc dòng của chính mình.
--
-- KHÔNG hỏng gì — đã soát mọi chỗ đọc bảng này:
--   • Trình duyệt (3 chỗ) đều ĐÃ tự lọc .eq("owner_id", profile.id):
--       dashboard/studio/calendar/StudioTab.tsx, TeamTab.tsx,
--       dashboard/studio/contracts/[id]/page.tsx
--     → dòng của studio khác vốn đã không hiện ra; policy cũ chỉ là cửa mở
--       sẵn cho ai gọi thẳng API Supabase bằng anon key.
--   • Mọi lượt đọc LIÊN STUDIO (cổng thợ, dò trùng lịch) đi qua service role
--     nên không chịu RLS: api/crew, api/crew-calendar/[token],
--     api/studio/crew-schedule, api/studio/contract-crew.
--     crew-schedule/route.ts còn ghi rõ trong comment là nó đi service role
--     CHÍNH VÌ bảng này chỉ mở policy đọc hẹp.
--
-- Dòng thợ tự khai (created_by = 'crew') có owner_id = null nên sau bản vá
-- không đọc được từ trình duyệt — nhưng ba chỗ đọc ở trên vốn đã lọc theo
-- owner_id nên cũng chưa bao giờ thấy chúng; studio vẫn xem qua
-- api/studio/crew-schedule như cũ.
--
-- Chạy trước khi deploy.
-- ─────────────────────────────────────────────────────────────────────────

drop policy if exists crew_unavailable_read on public.crew_unavailable;

create policy crew_unavailable_read on public.crew_unavailable
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/rental.sql — Phòng váy: kho trang phục & đơn thuê
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists rental_items_owner_all on public.rental_items;

create policy rental_items_owner_all on public.rental_items
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists rental_orders_owner_all on public.rental_orders;

create policy rental_orders_owner_all on public.rental_orders
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- Dòng đơn: gated theo quyền sở hữu đơn cha.
drop policy if exists rental_order_items_owner_all on public.rental_order_items;

create policy rental_order_items_owner_all on public.rental_order_items
  for all using (
    exists (select 1 from public.rental_orders o
            where o.id = order_id and (o.owner_id = auth.uid() or public.is_admin()))
  ) with check (
    exists (select 1 from public.rental_orders o
            where o.id = order_id and (o.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/site_views.sql — Đếm lượt xem website studio
-- ══════════════════════════════════════════════════════════════════════════

-- Chủ studio (và admin) chỉ ĐỌC số liệu của site mình.
drop policy if exists site_views_owner_read on public.site_views;

create policy site_views_owner_read on public.site_views
  for select using (
    exists (
      select 1 from public.sites s
      where s.id = site_id and (s.owner_id = auth.uid() or public.is_admin())
    )
  );

revoke all on function public.bump_site_view(uuid) from public, anon, authenticated;

grant execute on function public.bump_site_view(uuid) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_drive_sync.sql — Đồng bộ Google Drive cho hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

-- Không để lộ refresh token ra trình duyệt: khóa mọi quyền của anon/authenticated,
-- bật RLS mà KHÔNG tạo policy → chỉ service-role (bỏ qua RLS) mới truy cập được.
revoke all on public.studio_drive from anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_zalo.sql — Tự động nhắn Zalo theo từng studio
-- ══════════════════════════════════════════════════════════════════════════

-- Không để lộ token/cookie ra trình duyệt: khoá mọi quyền của anon/authenticated,
-- bật RLS mà KHÔNG tạo policy → chỉ service-role (bỏ qua RLS) mới truy cập được.
revoke all on public.studio_zalo from anon, authenticated;

drop policy if exists zalo_messages_owner_read on public.zalo_messages;

create policy zalo_messages_owner_read on public.zalo_messages
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/website_chat_config.sql — Cấu hình chatbox website
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists website_chat_config_owner_read on public.website_chat_config;

create policy website_chat_config_owner_read on public.website_chat_config
  for select using (owner_id = auth.uid() or public.is_admin());

drop policy if exists website_chat_config_owner_insert on public.website_chat_config;

create policy website_chat_config_owner_insert on public.website_chat_config
  for insert with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists website_chat_config_owner_update on public.website_chat_config;

create policy website_chat_config_owner_update on public.website_chat_config
  for update using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/website_leads.sql — Lead & hội thoại từ chatbox
-- ══════════════════════════════════════════════════════════════════════════

-- Chủ studio (và admin) ĐỌC lead của mình.
drop policy if exists website_leads_owner_read on public.website_leads;

create policy website_leads_owner_read on public.website_leads
  for select using (owner_id = auth.uid() or public.is_admin());

-- Chủ studio (và admin) cập nhật trạng thái lead của mình (đã liên hệ / đóng).
drop policy if exists website_leads_owner_update on public.website_leads;

create policy website_leads_owner_update on public.website_leads
  for update using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- GHI (insert) chỉ qua service-role: không cấp quyền insert cho anon/authenticated.
revoke insert on public.website_leads from anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_dislikes.sql — Ảnh khách 'không thích' trong album chọn ảnh
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists dislikes_owner_rw on public.dislikes;

create policy dislikes_owner_rw on public.dislikes
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/lifecycle_followup.sql — Theo đuổi khách chưa chọn ảnh · hạn lưu trữ ảnh gốc · hạn hiệu lực báo giá
-- ══════════════════════════════════════════════════════════════════════════

-- BẮT BUỘC: migrations/c1_profiles_column_grants.sql đã THU HỒI quyền UPDATE
-- toàn bảng profiles và chỉ cấp lại theo từng cột. Không cấp thêm hai cột này
-- thì thẻ "Chính sách studio" lưu sẽ im lặng không đổi được gì.
-- Cả hai đều là cấu hình vô hại (số tháng / số ngày), không phải cột nhạy cảm
-- như role hay plan.
grant update (storage_months, quote_valid_days) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/referral_deposit.sql — Khách giới thiệu khách · đặt cọc giữ ngày (chạy sau lifecycle_followup)
-- ══════════════════════════════════════════════════════════════════════════

-- c1_profiles_column_grants.sql đã THU HỒI quyền UPDATE toàn bảng profiles và
-- chỉ cấp lại theo cột. Không có dòng này thì thẻ chính sách lưu sẽ im lặng
-- không đổi được gì. Ba cột này đều là số tiền cấu hình, không nhạy cảm.
grant update (referral_reward, referral_discount, booking_deposit)
  on public.profiles to authenticated;

drop policy if exists studio_referrals_owner_all on public.studio_referrals;

create policy studio_referrals_owner_all on public.studio_referrals
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_appointments.sql — Lịch studio: lịch trang điểm / thử đồ / tư vấn, phòng & nguồn lực
-- ══════════════════════════════════════════════════════════════════════════

-- Cùng luật với studio_events: mọi thành viên của studio đều dùng được. Cổng
-- khách và cổng thợ (không đăng nhập) đi qua service-role như các cổng khác.
drop policy if exists studio_appointments_owner_all on public.studio_appointments;

create policy studio_appointments_owner_all on public.studio_appointments
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));

drop policy if exists studio_rooms_owner_all on public.studio_rooms;

create policy studio_rooms_owner_all on public.studio_rooms
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_branches.sql — Chi nhánh studio: nhiều cơ sở trong một tài khoản (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_branches_owner_all on public.studio_branches;

create policy studio_branches_owner_all on public.studio_branches
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/upgrade_payment.sql — Thanh toán gói dịch vụ: QR chuyển khoản, studio báo đã chuyển, admin xác nhận
-- ══════════════════════════════════════════════════════════════════════════

-- Chủ tài khoản ĐỌC yêu cầu của chính mình: trang thanh toán phải hiện được số
-- tiền, mã nội dung và trạng thái duyệt. Chính sách cũ chỉ cho admin đọc.
-- (Ghi vẫn chỉ qua service-role — studio không được tự đổi trạng thái.)
drop policy if exists upgrade_requests_owner_read on public.upgrade_requests;

create policy upgrade_requests_owner_read on public.upgrade_requests
  for select using (user_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_deposit_percent.sql — % cọc hợp đồng do studio tự đặt
-- ══════════════════════════════════════════════════════════════════════════

-- Chủ studio tự sửa được (giống booking_deposit ở migration referral_deposit).
-- Cấp quyền theo CỘT: vá C1 chặn UPDATE cả bảng profiles để không ai tự nâng
-- vai trò của mình.
grant update (contract_deposit_percent) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/inbox_unified.sql — Hộp thư hợp nhất: gom tin Zalo/Facebook/Instagram/website về một chỗ
-- ══════════════════════════════════════════════════════════════════════════

-- Token page nằm trong bảng này ⇒ khoá trước, rồi cấp lại ĐÚNG những cột không
-- bí mật. Không thể khoá sạch như `studio_zalo`: màn hộp thư join sang đây để
-- lấy tên kênh và nền tảng của từng hội thoại, khoá hết thì câu join bị từ chối
-- quyền và cả danh sách trống. RLS lọc theo DÒNG, grant lọc theo CỘT — cần cả
-- hai: policy cho thành viên studio đọc dòng của mình, grant để `secret` không
-- bao giờ nằm trong tập cột đọc được, kể cả khi ai đó gọi thẳng PostgREST.
-- GHI vẫn chỉ service-role: không cấp insert/update/delete cho ai.
revoke all on public.inbox_channels from anon, authenticated;

grant select (
  id, owner_id, platform, external_id, name, status, ai_mode,
  last_error, connected_at, updated_at
) on public.inbox_channels to authenticated;

drop policy if exists inbox_channels_member_read on public.inbox_channels;

create policy inbox_channels_member_read on public.inbox_channels
  for select using (public.is_studio_member(owner_id));

drop policy if exists inbox_contacts_member_all on public.inbox_contacts;

create policy inbox_contacts_member_all on public.inbox_contacts
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));

drop policy if exists inbox_conversations_member_all on public.inbox_conversations;

create policy inbox_conversations_member_all on public.inbox_conversations
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));

drop policy if exists inbox_messages_member_all on public.inbox_messages;

create policy inbox_messages_member_all on public.inbox_messages
  for all using (public.is_studio_member(owner_id))
  with check (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/automations.sql — Việc tự động theo trạng thái hợp đồng (chạy SAU album_selection_done)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_automations_owner_all on public.studio_automations;

create policy studio_automations_owner_all on public.studio_automations
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- Sổ đã chạy: studio ĐỌC được (để màn cấu hình hiện "đã chạy 12 lần"), nhưng
-- GHI chỉ qua service-role ở cron. Cho client ghi thì một studio có thể tự đánh
-- dấu "đã chạy" để chặn luật của chính mình một cách khó hiểu.
drop policy if exists studio_automation_log_read on public.studio_automation_log;

create policy studio_automation_log_read on public.studio_automation_log
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/crew_timesheet.sql — Chấm công thợ & khoảng rảnh (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- Chấm công: studio đọc/sửa dòng của CHÍNH mình (nhập bù, sửa giờ sai). Thợ ghi
-- qua service-role ở cổng thợ công khai, nên không cần policy cho anon.
drop policy if exists crew_timesheet_owner_all on public.crew_timesheet;

create policy crew_timesheet_owner_all on public.crew_timesheet
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

-- Khoảng rảnh: mọi studio đã đăng nhập ĐỌC được (để phân công thấy ai trống),
-- giống hệt cách crew_unavailable đang làm — đây là thông tin xếp lịch, không
-- nhạy cảm. Ghi đi qua service-role từ cổng thợ.
drop policy if exists crew_available_read on public.crew_available;

create policy crew_available_read on public.crew_available
  for select using (auth.role() = 'authenticated');


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vendors.sql — Nhà cung cấp & đơn đặt ngoài
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_vendors_owner_all on public.studio_vendors;

create policy studio_vendors_owner_all on public.studio_vendors
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

drop policy if exists vendor_orders_owner_all on public.vendor_orders;

create policy vendor_orders_owner_all on public.vendor_orders
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/accounting.sql — Phiếu thu có số & khoá sổ kế toán
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_receipt_seq_owner_all on public.studio_receipt_seq;

create policy studio_receipt_seq_owner_all on public.studio_receipt_seq
  for all using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid() or public.is_admin());

revoke all on function public.next_receipt_no(uuid, integer) from public, anon;

grant execute on function public.next_receipt_no(uuid, integer) to authenticated, service_role;

-- BẮT BUỘC: c1_profiles_column_grants.sql đã thu hồi UPDATE toàn bảng profiles.
-- Không cấp cột này thì nút "Khoá sổ" bấm xong im lặng không đổi gì.
grant update (books_closed_until) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/weather.sql — Toạ độ điểm chụp cho dự báo thời tiết (chạy SAU studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- BẮT BUỘC: migrations/c1_profiles_column_grants.sql đã THU HỒI quyền UPDATE
-- toàn bảng profiles và chỉ cấp lại theo từng cột. Không cấp ba cột này thì thẻ
-- "Vị trí studio" lưu sẽ im lặng không đổi được gì.
-- Cả ba đều vô hại (toạ độ + địa chỉ), không phải cột nhạy cảm như role/plan.
grant update (studio_lat, studio_lng, studio_address) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_people.sql — Gom ảnh theo từng người trong album (chạy SAU schema.sql — cần albums + photos)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists album_people_owner_rw on public.album_people;

create policy album_people_owner_rw on public.album_people
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

drop policy if exists album_photo_people_owner_rw on public.album_photo_people;

/*
 * Ngoài quyền sở hữu, policy này còn là HÀNG RÀO TOÀN VẸN cho hai chỗ mà khoá
 * ngoại không với tới được: người và ảnh phải thuộc ĐÚNG album_id đã ghi. Không
 * có nó, một lỗi lập trình trộn album A với album B vẫn ghi được, và khách album
 * A sẽ thấy chip lọc ra ảnh của album B.
 */
create policy album_photo_people_owner_rw on public.album_photo_people
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (
      select 1
      from public.album_people p
      join public.albums a on a.id = p.album_id
      join public.photos ph on ph.id = photo_id
      where p.id = person_id
        and p.album_id = album_photo_people.album_id
        and ph.album_id = album_photo_people.album_id
        and (a.owner_id = auth.uid() or public.is_admin())
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_faces.sql — Kho khuôn mặt đã quét — để lượt quét tự động chạy tiếp được (chạy SAU album_people)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists album_faces_owner_rw on public.album_faces;

create policy album_faces_owner_rw on public.album_faces
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    -- Cũng là hàng rào toàn vẹn: ảnh phải thuộc ĐÚNG album đã ghi, giống policy
    -- của album_photo_people. Khoá ngoại không kiểm được điều đó.
    exists (
      select 1
      from public.albums a
      join public.photos ph on ph.id = photo_id
      where a.id = album_faces.album_id
        and ph.album_id = album_faces.album_id
        and (a.owner_id = auth.uid() or public.is_admin())
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/kho_khuon_mat.sql — Kho khuôn mặt dạng file trong Storage (bucket face-kho, chỉ service-role)
-- ══════════════════════════════════════════════════════════════════════════

-- ── Đợt 2: CHỦ ALBUM đọc được kho của album mình ─────────────────────────────
-- Lượt gom người chạy trên máy studio (src/lib/face-local-runner.ts) đọc kho
-- thẳng từ Storage, không vòng qua Vercel. Chỉ ĐỌC, chỉ thư mục <album_id> của
-- album mình (hoặc admin). Khách vẫn không đọc được gì; ghi vẫn chỉ service-role.
drop policy if exists face_kho_owner_read on storage.objects;

create policy face_kho_owner_read on storage.objects
  for select to authenticated using (
    bucket_id = 'face-kho'
    and exists (
      select 1 from public.albums a
      where a.id::text = split_part(name, '/', 1)
        and (a.owner_id = auth.uid() or public.is_admin())
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/phien_ban_du_lieu_desktop.sql — Số phiên bản dữ liệu mỗi studio cho mstudo desktop: trả 304 không đọc bảng nào (chạy SAU contract_edit_requests, quote_items)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.bump_studio_data_version() from public, anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bank_auto_reconcile.sql — Tự xác nhận chuyển khoản qua SePay: mã đợt, khoá webhook, sổ giao dịch (chạy SAU referral_deposit)
-- ══════════════════════════════════════════════════════════════════════════

-- Chỉ chủ studio (và admin) đọc được khoá. Tạo và đổi khoá đi qua
-- /api/studio/bank-hook để khoá luôn do máy chủ sinh ngẫu nhiên, nên RLS chỉ
-- cho đọc.
drop policy if exists studio_bank_hooks_owner_read on public.studio_bank_hooks;

create policy studio_bank_hooks_owner_read on public.studio_bank_hooks
  for select using (owner_id = auth.uid() or public.is_admin());

drop policy if exists studio_bank_transactions_owner_read on public.studio_bank_transactions;

create policy studio_bank_transactions_owner_read on public.studio_bank_transactions
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_cancel_reschedule.sql — Huỷ hợp đồng (hoàn / giữ cọc, chính sách huỷ) + lịch sử dời lịch
-- ══════════════════════════════════════════════════════════════════════════

-- c1_profiles_column_grants.sql thu hồi UPDATE toàn bảng profiles, chỉ cấp lại
-- theo cột. Thiếu dòng này thì thẻ chính sách lưu im lặng không đổi gì.
grant update (cancel_early_days, cancel_early_refund_pct, cancel_late_refund_pct)
  on public.profiles to authenticated;

-- Đọc: chủ hợp đồng + admin. Ghi đi qua /api/studio/contracts/[id]/reschedule
-- (service-role) vì một lần dời còn kéo theo lịch thợ, hạn thu, lịch hẹn.
drop policy if exists contract_reschedules_owner_read on public.contract_reschedules;

create policy contract_reschedules_owner_read on public.contract_reschedules
  for select using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and (c.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/contract_addenda.sql — Khoá giá sau khi khách ký + phụ lục hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists contract_addenda_member_read on public.contract_addenda;

create policy contract_addenda_member_read on public.contract_addenda
  for select using (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_vouchers.sql — Voucher / thẻ quà tặng của studio (chạy SAU contract_cancel_reschedule)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_vouchers_member_read on public.studio_vouchers;

create policy studio_vouchers_member_read on public.studio_vouchers
  for select using (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_voucher_program.sql — Chương trình voucher ưu đãi tự gắn mọi hợp đồng (chạy SAU studio_vouchers_loyalty)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_voucher_program_member_read on public.studio_voucher_program;

create policy studio_voucher_program_member_read on public.studio_voucher_program
  for select using (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_saved_signature.sql — Lưu chữ ký Bên A của studio để ký hợp đồng một chạm
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_saved_signature_member_read on public.studio_saved_signature;

create policy studio_saved_signature_member_read on public.studio_saved_signature
  for select using (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/studio_audit_log.sql — Nhật ký thao tác tiền & hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_audit_log_read on public.studio_audit_log;

create policy studio_audit_log_read on public.studio_audit_log
  for select using (
    owner_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.profiles p
               where p.id = auth.uid() and p.studio_owner_id = studio_audit_log.owner_id
                 and p.studio_role = 'accountant')
  );

revoke insert, update, delete on public.studio_audit_log from authenticated, anon;

revoke execute on function public.audit_write(uuid, text, text, uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_quyen_rpc_storage.sql — Vá bảo mật: RPC chỉ service-role, số phiếu thu, storage, crew_account, affiliate_codes
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.next_receipt_no(uuid, integer) from public, anon;

grant execute on function public.next_receipt_no(uuid, integer) to authenticated, service_role;

-- ── 3) Storage: bỏ quyền LIỆT KÊ công khai, ghi chỉ trong thư mục của mình ───
-- Ba bucket đều PUBLIC: ảnh vẫn mở được bằng URL công khai mà không cần policy
-- SELECT nào. Policy SELECT chỉ mở thêm đường LIỆT KÊ toàn bucket — với
-- payment-proofs nghĩa là ai cũng duyệt được ảnh chuyển khoản (tên, số tài
-- khoản, số tiền) của mọi studio.
--
-- Đường dẫn thật trong app (đã đối chiếu):
--   • /api/upload (client của user)      → `<user_id>/<ts>.<ext>`
--   • /api/upload/large (URL ký sẵn)     → `tmp/<user_id>/<uuid>.<ext>`
--   • /api/c/[token]/proof, /api/book/deposit (service-role) → `client/…`, `booking/…`
--   • thiệp cưới (service-role / URL ký sẵn) → wedding-photos, không qua RLS
-- Service-role và URL ký sẵn bỏ qua RLS, nên chỉ hai dạng đầu cần policy.
--
-- Vẫn giữ SELECT trong thư mục của chính mình: Storage đòi quyền SELECT cho
-- `upload(…, { upsert: true })` và `remove()` (ContractEditor xoá ảnh CK cũ).
--
-- Dùng split_part thay cho storage.foldername(): cùng nghĩa (đoạn trước dấu
-- '/' đầu tiên) mà không phụ thuộc hàm riêng của Supabase.

-- payment-proofs
drop policy if exists payment_proofs_read on storage.objects;

create policy payment_proofs_read on storage.objects
  for select to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_insert on storage.objects;

create policy payment_proofs_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_update on storage.objects;

create policy payment_proofs_update on storage.objects
  for update to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  ) with check (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists payment_proofs_delete on storage.objects;

create policy payment_proofs_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'payment-proofs'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

-- logos
drop policy if exists logos_read on storage.objects;

create policy logos_read on storage.objects
  for select to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_write on storage.objects;

create policy logos_write on storage.objects
  for insert to authenticated with check (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_update on storage.objects;

create policy logos_update on storage.objects
  for update to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  ) with check (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

drop policy if exists logos_delete on storage.objects;

create policy logos_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'logos'
    and (split_part(name, '/', 1) = auth.uid()::text
         or (split_part(name, '/', 1) = 'tmp' and split_part(name, '/', 2) = auth.uid()::text))
  );

-- wedding-photos: mọi thao tác đi qua service-role / URL ký sẵn; khách xem ảnh
-- bằng URL công khai. Policy đọc chỉ còn tác dụng cho phép liệt kê → bỏ.
drop policy if exists wedding_photos_read on storage.objects;

-- ── 4) crew_account: không cho client đọc ────────────────────────────────────
-- Bảng giữ `calendar_token` — ai có token là tải được feed lịch (.ics) của thợ,
-- gồm tên khách và địa điểm. Policy cũ cho MỌI tài khoản đăng nhập đọc cả bảng.
-- App chỉ đọc/ghi nó qua service-role (/api/crew, /api/crew-calendar), nên bỏ
-- hẳn policy: RLS bật mà không có policy = chỉ service-role chạm được.
drop policy if exists crew_account_read on public.crew_account;

-- ── 5) affiliate_codes: chủ mã chỉ được ĐỌC ──────────────────────────────────
-- `for all` cho phép người dùng tự sửa `code` (giành mã đẹp của người khác khi
-- mã cũ bị tắt) hay tự bật lại `active` mà admin đã tắt. Mọi thao tác ghi đều
-- đi qua service-role (RPC get_or_create_affiliate_code, upgrade-activate).
drop policy if exists affiliate_codes_owner on public.affiliate_codes;

create policy affiliate_codes_owner on public.affiliate_codes
  for select using (user_id = auth.uid());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/vai_tro_tho_tu_dat.sql — Vai trò thợ studio tự đặt (đổi tên / ẩn / thêm vai trò) + bỏ ràng buộc vai trò contract_crew (chạy SAU crew_role_makeup)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_crew_roles_member_read on public.studio_crew_roles;

create policy studio_crew_roles_member_read on public.studio_crew_roles
  for select using (public.is_studio_member(owner_id));

drop policy if exists studio_crew_roles_manager_write on public.studio_crew_roles;

create policy studio_crew_roles_manager_write on public.studio_crew_roles
  for all
  using (
    owner_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.profiles p
               where p.id = auth.uid() and p.studio_owner_id = owner_id and p.studio_role = 'manager')
  )
  with check (
    owner_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.profiles p
               where p.id = auth.uid() and p.studio_owner_id = owner_id and p.studio_role = 'manager')
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tang_toc_thu_vien_album.sql — Tăng tốc thư viện album: chỉ mục, hàm đếm album_library_stats, policy RLS dạng initPlan (chạy SAU album_dislikes)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.album_library_stats(uuid) from public, anon;

grant execute on function public.album_library_stats(uuid) to authenticated, service_role;

-- ── 3) Policy dạng initPlan — CÙNG ý nghĩa với schema.sql / album_dislikes.sql ─
drop policy if exists albums_owner_all on public.albums;

create policy albums_owner_all on public.albums
  for all using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (owner_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists photos_owner_all on public.photos;

create policy photos_owner_all on public.photos
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  );

drop policy if exists selections_owner_rw on public.selections;

create policy selections_owner_rw on public.selections
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  );

drop policy if exists dislikes_owner_rw on public.dislikes;

create policy dislikes_owner_rw on public.dislikes
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = (select auth.uid()) or (select public.is_admin())))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dem_anh_album_san.sql — Thư viện album: số ảnh từng album đếm sẵn bằng trigger, album_library_stats đọc số đó (chạy SAU tang_toc_thu_vien_album)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on table public.album_photo_counts from public, anon, authenticated;

revoke all on function public.album_photo_counts_ins() from public, anon, authenticated;

revoke all on function public.album_photo_counts_del() from public, anon, authenticated;

revoke all on function public.album_photo_counts_move() from public, anon, authenticated;

revoke all on function public.album_library_stats(uuid) from public, anon;

grant execute on function public.album_library_stats(uuid) to authenticated, service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ai_providers.sql — API key AI nhập trong trang quản trị: key chung của admin + key riêng của từng studio (đã mã hoá)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on public.admin_ai_providers from anon, authenticated;

revoke all on public.studio_ai_providers from anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/anh_in_tang.sql — Ảnh in tặng: số ảnh in theo hợp đồng + khách chọn ảnh in trong album giao khách
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists print_picks_owner_rw on public.print_picks;

create policy print_picks_owner_rw on public.print_picks
  for all using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  )
  with check (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ke_hoach_cuoi.sql — Kế hoạch cưới của khách trên cổng khách: việc cần làm, ngân sách, lịch trình ngày cưới + bật/tắt theo hợp đồng
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists wedding_plans_member_read on public.wedding_plans;

create policy wedding_plans_member_read on public.wedding_plans
  for select using (public.is_studio_member(owner_id));


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/luu_chon_anh_tung_phan.sql — Lưu lựa chọn ảnh của khách theo phần chênh trong một transaction: hàm save_album_selection (chạy SAU album_dislikes)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.save_album_selection(uuid, text, text, uuid[], jsonb, uuid[]) from public, anon, authenticated;

grant execute on function public.save_album_selection(uuid, text, text, uuid[], jsonb, uuid[]) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/hop_dong_yeu_cau_studio.sql — Hợp đồng: tên cô dâu/chú rể, tên & ghi chú ngày chính, nội dung chuyển khoản chỉ số HĐ (tuỳ chọn kèm ngày)
-- ══════════════════════════════════════════════════════════════════════════

-- BẮT BUỘC: migrations/c1_profiles_column_grants.sql đã thu hồi quyền UPDATE cả
-- bảng profiles — cột mới phải cấp riêng thì chủ studio mới tự lưu được.
grant update (qr_note_date) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/noi_dung_ck_tu_nhap.sql — Nội dung chuyển khoản QR hợp đồng: studio tự nhập (chèn {so_hd}, {ngay})
-- ══════════════════════════════════════════════════════════════════════════

-- Vá C1 đã thu hồi quyền UPDATE cả bảng profiles — cấp riêng cột mới.
grant update (qr_note_template) on public.profiles to authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ghep_layout.sql — Ghép layout ảnh đăng mạng xã hội trong album giao khách: bật/tắt theo hợp đồng và album lẻ + bộ layout khách giữ 1 ngày
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists album_collages_owner_read on public.album_collages;

create policy album_collages_owner_read on public.album_collages
  for select using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );

grant update (collage_brand) on public.profiles to authenticated;

drop policy if exists album_collage_events_owner_read on public.album_collage_events;

create policy album_collage_events_owner_read on public.album_collage_events
  for select using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/gioi_han_tan_suat.sql — Giới hạn tần suất bền không cần Upstash: bộ đếm chống dò mật khẩu album / SĐT trong Postgres
-- ══════════════════════════════════════════════════════════════════════════

revoke all on table public.rate_limit_hits from public, anon, authenticated;

revoke all on function public.rate_limit_hit(text, int) from public, anon, authenticated;

grant execute on function public.rate_limit_hit(text, int) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/he_thong_van_hanh.sql — Sức khoẻ hệ thống: nhật ký lượt chạy cron / SQL lúc deploy, lỗi máy chủ gộp theo ngày, dung lượng database & storage (chỉ service-role)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on table public.system_runs from public, anon, authenticated;

revoke all on table public.system_errors from public, anon, authenticated;

revoke all on function public.log_system_error(text, text, text, text, jsonb) from public, anon, authenticated;

revoke all on function public.system_run_state() from public, anon, authenticated;

revoke all on function public.system_stats() from public, anon, authenticated;

revoke all on function public.prune_system_logs() from public, anon, authenticated;

grant all on table public.system_runs to service_role;

grant all on table public.system_errors to service_role;

grant execute on function public.log_system_error(text, text, text, text, jsonb) to service_role;

grant execute on function public.system_run_state() to service_role;

grant execute on function public.system_stats() to service_role;

grant execute on function public.prune_system_logs() to service_role;

revoke all on table public.system_error_resolved from public, anon, authenticated;

grant all on table public.system_error_resolved to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/luu_luong.sql — Lưu lượng theo ngày: ước tính egress Supabase do app tự đếm + số liệu Vercel (workflow Đo lưu lượng), chỉ service-role
-- ══════════════════════════════════════════════════════════════════════════

revoke all on public.system_usage from anon, authenticated;

revoke all on function public.usage_add(date, text, text, bigint, bigint) from public, anon, authenticated;

grant execute on function public.usage_add(date, text, text, bigint, bigint) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/chup_theo_khung_gio.sql — Chụp theo khung giờ (mini-session): đợt chụp, khoá khung UNIQUE, giữ chỗ chờ cọc, tự sinh lịch làm việc (chạy SAU referral_deposit và studio_appointments)
-- ══════════════════════════════════════════════════════════════════════════

-- ── Quyền ───────────────────────────────────────────────────────────────────
-- Thành viên studio chỉ đọc; không có policy ghi → mọi lệnh ghi qua máy chủ.
drop policy if exists studio_mini_sessions_member_read on public.studio_mini_sessions;

create policy studio_mini_sessions_member_read on public.studio_mini_sessions
  for select to authenticated using (public.is_studio_member(owner_id));

drop policy if exists studio_mini_slots_member_read on public.studio_mini_slots;

create policy studio_mini_slots_member_read on public.studio_mini_slots
  for select to authenticated using (public.is_studio_member(owner_id));

revoke all on public.studio_mini_sessions from anon;

revoke all on public.studio_mini_slots from anon;

revoke insert, update, delete, truncate on public.studio_mini_sessions from authenticated;

revoke insert, update, delete, truncate on public.studio_mini_slots from authenticated;

revoke all on function public.mini_book_slot(uuid, integer, text, text, text, boolean, text, text, integer) from public, anon, authenticated;

grant execute on function public.mini_book_slot(uuid, integer, text, text, text, boolean, text, text, integer) to service_role;

revoke all on function public.mini_release_expired(uuid) from public, anon, authenticated;

grant execute on function public.mini_release_expired(uuid) to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/dung_thu_va_het_han.sql — Dùng thử & hết hạn gói: tài khoản đã mua gói không dùng thử được nữa; cron hạ mọi gói hết hạn về free; hạn mức album coi gói hết hạn là free (chạy SAU han_muc_album_may_chu, atomic_redemptions)
-- ══════════════════════════════════════════════════════════════════════════

-- null = chưa từng mua gói

-- Cột nhạy cảm: không cấp quyền UPDATE cho client (c1_profiles_column_grants.sql
-- dùng danh sách trắng theo cột, nên cột mới mặc định đã bị khoá — nhắc lại cho
-- chắc nếu database từng được cấp update cả bảng).
revoke update (paid_plan_at) on public.profiles from authenticated, anon;

revoke all on function public.downgrade_expired_plans() from public, anon, authenticated;

grant execute on function public.downgrade_expired_plans() to service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/ma_so_khong_trung.sql — Mã hợp đồng / báo giá không trùng: bộ đếm nguyên tử theo studio + tháng (chạy SAU schema.sql)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.next_studio_code(uuid, text, text) from public, anon;

grant execute on function public.next_studio_code(uuid, text, text) to authenticated, service_role;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_ra_soat_11_2026.sql — Rà soát bảo mật 11/2026: crew_available/crew_shift_plan chỉ đọc của studio mình; chặn tự sửa subdomain/custom_domain qua REST (chạy SAU crew_timesheet, crew_schedule)
-- ══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- Rà soát bảo mật 11/2026 — ba lỗ RLS (chạy SAU crew_timesheet, crew_schedule)
--
-- 1) crew_available / crew_shift_plan: thôi cho MỌI tài khoản đọc toàn bảng.
--    Policy cũ `auth.role() = 'authenticated'` = ai đăng ký một tài khoản
--    miễn phí cũng gọi thẳng REST lấy được SĐT mọi thợ kèm owner_id studio
--    — đúng lỗi đã vá cho crew_unavailable (crew_unavailable_rls_rieng_tu.sql)
--    mà hai bảng anh em này bị sót. Mọi chỗ đọc từ trình duyệt đã tự lọc:
--      • StudioTab.tsx: crew_available .eq("owner_id", profile.id)
--      • TeamTab.tsx:   crew_shift_plan .in("phone", <SĐT thợ trong sổ studio>)
--    Đọc liên studio (cổng thợ) đi service role, không chịu RLS.
--
-- 2) sites.subdomain / custom_domain / custom_domain_verified: chỉ ghi được
--    qua route máy chủ (service role). RLS sites_owner_all cho chủ site sửa MỌI
--    cột, nên PATCH thẳng REST là vượt được danh sách tên dành riêng
--    (login., billing.…) và tự đặt custom_domain_verified = true, bỏ qua cả
--    kiểm tra gói. /api/site/subdomain và /api/site/domain đã chuyển sang ghi
--    bằng service role nên không bị trigger này chặn.
-- ─────────────────────────────────────────────────────────────────────────

drop policy if exists crew_available_read on public.crew_available;

create policy crew_available_read on public.crew_available
  for select using (owner_id = auth.uid() or public.is_admin());

-- crew_shift_plan không có owner_id: studio (kể cả nhân viên của studio) đọc
-- được ca của những SĐT có trong sổ thợ của mình.
drop policy if exists crew_shift_plan_read on public.crew_shift_plan;

create policy crew_shift_plan_read on public.crew_shift_plan
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.studio_crew sc
      where sc.phone = crew_shift_plan.phone
        and public.is_studio_member(sc.owner_id)
    )
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/yeu_cau_sua_anh.sql — Yêu cầu sửa ảnh: khách khoanh chỗ cần sửa, studio sửa, khách duyệt trước/sau
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists photo_edit_requests_owner_rw on public.photo_edit_requests;

drop policy if exists photo_edit_requests_owner_read on public.photo_edit_requests;

create policy photo_edit_requests_owner_read on public.photo_edit_requests
  for select using (
    exists (select 1 from public.albums a
            where a.id = album_id and (a.owner_id = auth.uid() or public.is_admin()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_may_studio.sql — Album từ máy studio (MStudo Desktop 1.4): máy chính + Cloudflare Tunnel, bản đồ ảnh trên máy, cài đặt đồng bộ Drive / định dạng tên thư mục (chạy SAU schema.sql, desktop_devices)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on public.studio_local from anon, authenticated;

revoke all on public.contract_local from anon, authenticated;

revoke all on public.album_local from anon, authenticated;

revoke all on public.album_local_photos from anon, authenticated;

revoke all on public.local_thumb_folders from anon, authenticated;

revoke all on public.local_thumb_albums from anon, authenticated;


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/album_theo_su_kien.sql — Thêm album cho sự kiện khác trong cùng hợp đồng (đính hôn + đám cưới = hai album)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists contract_albums_owner_read on public.contract_albums;

create policy contract_albums_owner_read on public.contract_albums
  for select using (owner_id = auth.uid() or public.is_admin());


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/tha_tim_album_giao.sql — Khách thả tim ở album giao khách: lưu về studio, hiện ở tab Khách chọn
-- ══════════════════════════════════════════════════════════════════════════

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


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/phan_quyen_vai_tro_hop_dong.sql — Phân quyền theo vai trò cho hợp đồng: staff chỉ hợp đồng được giao, quản lý chi nhánh chỉ chi nhánh mình, kế toán chỉ đọc, chỉ chủ studio huỷ / hoàn tiền, tài khoản bị khoá mất quyền (chạy CUỐI)
-- ══════════════════════════════════════════════════════════════════════════

revoke all on function public.contract_code_count(uuid, text) from public, anon;

grant execute on function public.contract_code_count(uuid, text) to authenticated, service_role;

-- ── 6) Policy ────────────────────────────────────────────────────────────────
-- Mỗi bảng hai policy: `…_member_read` (SELECT) và `…_member_write` (mọi lệnh
-- ghi). Bảng con lấy quyền theo hợp đồng cha qua contract_id.

-- studio_contracts
drop policy if exists studio_contracts_owner_all on public.studio_contracts;

drop policy if exists studio_contracts_member_read on public.studio_contracts;

create policy studio_contracts_member_read on public.studio_contracts
  for select using (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_read'))
    or (owner_id = (select public.studio_scope_owner('branch')) and branch_id = (select public.studio_my_branch()))
    or (owner_id = (select public.studio_scope_owner('assigned'))
        and (assigned_to = (select auth.uid()) or id = any ((select public.studio_my_product_contracts())::uuid[])))
  );

drop policy if exists studio_contracts_member_write on public.studio_contracts;

create policy studio_contracts_member_write on public.studio_contracts
  for all using (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_write'))
    or (owner_id = (select public.studio_scope_owner('branch')) and branch_id = (select public.studio_my_branch()))
    or (owner_id = (select public.studio_scope_owner('assigned')) and assigned_to = (select auth.uid()))
  ) with check (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_write'))
    or (owner_id = (select public.studio_scope_owner('branch')) and branch_id = (select public.studio_my_branch()))
    or (owner_id = (select public.studio_scope_owner('assigned')) and assigned_to = (select auth.uid()))
  );

-- contract_items
drop policy if exists contract_items_owner_all on public.contract_items;

drop policy if exists contract_items_member_read on public.contract_items;

create policy contract_items_member_read on public.contract_items
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_items_member_write on public.contract_items;

create policy contract_items_member_write on public.contract_items
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_crew (+ kế toán đánh dấu đã trả lương — xem trigger ở mục 5)
drop policy if exists contract_crew_owner_all on public.contract_crew;

drop policy if exists contract_crew_member_read on public.contract_crew;

create policy contract_crew_member_read on public.contract_crew
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_crew_member_write on public.contract_crew;

create policy contract_crew_member_write on public.contract_crew
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

drop policy if exists contract_crew_payroll_update on public.contract_crew;

create policy contract_crew_payroll_update on public.contract_crew
  for update using (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and c.owner_id = (select public.studio_scope_owner('accountant')))
  ) with check (
    exists (select 1 from public.studio_contracts c
            where c.id = contract_id and c.owner_id = (select public.studio_scope_owner('accountant')))
  );

-- contract_edit_requests
drop policy if exists contract_edit_requests_owner_all on public.contract_edit_requests;

drop policy if exists contract_edit_requests_member_read on public.contract_edit_requests;

create policy contract_edit_requests_member_read on public.contract_edit_requests
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_edit_requests_member_write on public.contract_edit_requests;

create policy contract_edit_requests_member_write on public.contract_edit_requests
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_payments: thêm hàng rào HOÀN TIỀN — khoản kind='refund' hay số âm chỉ
-- chủ studio ghi được (route huỷ ghi bằng service role, không qua đây).
drop policy if exists contract_payments_owner_all on public.contract_payments;

drop policy if exists contract_payments_member_read on public.contract_payments;

create policy contract_payments_member_read on public.contract_payments
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_payments_member_write on public.contract_payments;

create policy contract_payments_member_write on public.contract_payments
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
    and (
      (kind is distinct from 'refund' and coalesce(amount, 0) >= 0)
      or (select public.is_admin())
      or exists (select 1 from public.studio_contracts c
                 where c.id = contract_id and c.owner_id = (select public.studio_scope_owner('owner')))
    )
  );

-- contract_payment_plan
drop policy if exists contract_payment_plan_owner_all on public.contract_payment_plan;

drop policy if exists contract_payment_plan_member_read on public.contract_payment_plan;

create policy contract_payment_plan_member_read on public.contract_payment_plan
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_payment_plan_member_write on public.contract_payment_plan;

create policy contract_payment_plan_member_write on public.contract_payment_plan
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_tasks
drop policy if exists contract_tasks_owner_all on public.contract_tasks;

drop policy if exists contract_tasks_member_read on public.contract_tasks;

create policy contract_tasks_member_read on public.contract_tasks
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_tasks_member_write on public.contract_tasks;

create policy contract_tasks_member_write on public.contract_tasks
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_equipment
drop policy if exists contract_equipment_owner_all on public.contract_equipment;

drop policy if exists contract_equipment_member_read on public.contract_equipment;

create policy contract_equipment_member_read on public.contract_equipment
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_equipment_member_write on public.contract_equipment;

create policy contract_equipment_member_write on public.contract_equipment
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_products (+ người được giao hạng mục hậu kỳ đẩy được trạng thái của nó
-- từ cổng /staff, kể cả khi hợp đồng không giao cho họ)
drop policy if exists contract_products_owner_all on public.contract_products;

drop policy if exists contract_products_member_read on public.contract_products;

create policy contract_products_member_read on public.contract_products
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_products_member_write on public.contract_products;

create policy contract_products_member_write on public.contract_products
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

drop policy if exists contract_products_assignee_update on public.contract_products;

create policy contract_products_assignee_update on public.contract_products
  for update using (
    assigned_to = (select auth.uid())
    and exists (select 1 from public.studio_contracts c
                where c.id = contract_id and c.owner_id = (select public.studio_scope_owner('member')))
  ) with check (
    assigned_to = (select auth.uid())
    and exists (select 1 from public.studio_contracts c
                where c.id = contract_id and c.owner_id = (select public.studio_scope_owner('member')))
  );

-- contract_quote_options
drop policy if exists contract_quote_options_owner_all on public.contract_quote_options;

drop policy if exists contract_quote_options_member_read on public.contract_quote_options;

create policy contract_quote_options_member_read on public.contract_quote_options
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_quote_options_member_write on public.contract_quote_options;

create policy contract_quote_options_member_write on public.contract_quote_options
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_client_proofs: ảnh chuyển khoản khách tải lên (khách ghi qua route
-- service role). Trước đây chỉ chủ studio đọc được — nhưng màn hợp đồng hiện
-- chúng cho mọi vai trò mở được hợp đồng, nên giờ theo cùng luật hợp đồng.
drop policy if exists contract_client_proofs_owner on public.contract_client_proofs;

drop policy if exists contract_client_proofs_member_read on public.contract_client_proofs;

create policy contract_client_proofs_member_read on public.contract_client_proofs
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_client_proofs_member_write on public.contract_client_proofs;

create policy contract_client_proofs_member_write on public.contract_client_proofs
  for all using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  ) with check (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_write'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned')) and c.assigned_to = (select auth.uid()))))
  );

-- contract_reschedules / contract_addenda: chỉ ĐỌC từ trình duyệt (ghi đi qua
-- route service role), nay theo phạm vi hợp đồng thay vì chỉ-chủ / cả-studio.
drop policy if exists contract_reschedules_owner_read on public.contract_reschedules;

drop policy if exists contract_reschedules_member_read on public.contract_reschedules;

create policy contract_reschedules_member_read on public.contract_reschedules
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

drop policy if exists contract_addenda_member_read on public.contract_addenda;

create policy contract_addenda_member_read on public.contract_addenda
  for select using (
    exists (select 1 from public.studio_contracts c where c.id = contract_id and (
      (select public.is_admin())
      or c.owner_id = (select public.studio_scope_owner('all_read'))
      or (c.owner_id = (select public.studio_scope_owner('branch')) and c.branch_id = (select public.studio_my_branch()))
      or (c.owner_id = (select public.studio_scope_owner('assigned'))
          and (c.assigned_to = (select auth.uid()) or c.id = any ((select public.studio_my_product_contracts())::uuid[])))))
  );

-- studio_crew (sổ thợ): mọi thành viên đọc được để chọn thợ cho hợp đồng; quản
-- lý chi nhánh chỉ thấy thợ của cơ sở mình + thợ chưa gán cơ sở (thợ tự do dùng
-- chung). Ghi: chủ, manager, và branch_manager với thợ của cơ sở mình — đúng
-- nhóm MANAGERS của trang Nhân sự.
drop policy if exists studio_crew_owner_all on public.studio_crew;

drop policy if exists studio_crew_member_read on public.studio_crew;

create policy studio_crew_member_read on public.studio_crew
  for select using (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_read'))
    or owner_id = (select public.studio_scope_owner('assigned'))
    or (owner_id = (select public.studio_scope_owner('branch'))
        and (branch_id = (select public.studio_my_branch()) or branch_id is null))
  );

drop policy if exists studio_crew_member_write on public.studio_crew;

create policy studio_crew_member_write on public.studio_crew
  for all using (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_write'))
    or (owner_id = (select public.studio_scope_owner('branch')) and branch_id = (select public.studio_my_branch()))
  ) with check (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_write'))
    or (owner_id = (select public.studio_scope_owner('branch')) and branch_id = (select public.studio_my_branch()))
  );


-- ══════════════════════════════════════════════════════════════════════════
-- ▶ migrations/bao_mat_ra_soat_12_2026.sql — Rà soát bảo mật 12/2026: album hợp đồng phải cùng chủ, khoản chi theo vai trò, ghim album đúng gói, chốt quyền sửa cột profiles (chạy CUỐI)
-- ══════════════════════════════════════════════════════════════════════════

drop policy if exists studio_expenses_owner_all on public.studio_expenses;

drop policy if exists studio_expenses_role_all on public.studio_expenses;

create policy studio_expenses_role_all on public.studio_expenses
  for all using (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_read'))
    or (owner_id = (select public.studio_scope_owner('branch')) and (
          branch_id = (select public.studio_my_branch())
          or exists (select 1 from public.studio_contracts c
                     where c.id = contract_id and c.owner_id = studio_expenses.owner_id
                       and c.branch_id = (select public.studio_my_branch()))))
    or (owner_id = (select public.studio_scope_owner('assigned'))
        and exists (select 1 from public.studio_contracts c
                    where c.id = contract_id and c.owner_id = studio_expenses.owner_id
                      and c.assigned_to = (select auth.uid())))
  ) with check (
    (select public.is_admin())
    or owner_id = (select public.studio_scope_owner('all_read'))
    or (owner_id = (select public.studio_scope_owner('branch')) and (
          branch_id = (select public.studio_my_branch())
          or exists (select 1 from public.studio_contracts c
                     where c.id = contract_id and c.owner_id = studio_expenses.owner_id
                       and c.branch_id = (select public.studio_my_branch()))))
    or (owner_id = (select public.studio_scope_owner('assigned'))
        and exists (select 1 from public.studio_contracts c
                    where c.id = contract_id and c.owner_id = studio_expenses.owner_id
                      and c.assigned_to = (select auth.uid())))
  );

