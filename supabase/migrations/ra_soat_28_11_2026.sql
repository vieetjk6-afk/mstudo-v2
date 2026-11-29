-- ═══════════════════════════════════════════════════════════════════════════
--  RÀ SOÁT 28/11/2026 — ràng buộc CHÉO STUDIO + khoá chữ ký khách + chỉ mục
--
--  Chạy lại bao nhiêu lần cũng được (create or replace / if not exists / bọc
--  to_regclass). Mỗi khối đều KHÔNG đụng tới dữ liệu đang có — chỉ chặn ghi mới
--  sai từ nay về sau.
--
--  1. Hợp đồng chỉ gắn được album CỦA CHÍNH studio (gallery_album_id /
--     selection_album_id). Trước đây RLS chỉ kiểm owner_id của DÒNG hợp đồng,
--     khoá ngoại chỉ kiểm album tồn tại: một tài khoản miễn phí tự tạo hợp đồng
--     trỏ vào album có mật khẩu của studio khác rồi lấy trọn ảnh qua cổng khách
--     của chính nó, gửi đánh giá giả, cướp link chọn ảnh, sửa số ảnh in tặng.
--     (Code phía máy chủ cũng đã lọc theo chủ — đây là hàng rào thứ hai.)
--  2. Thiệp cưới / Love Story chỉ gắn được hợp đồng của chính studio — cùng lỗ
--     trên: thiệp mang QR mừng cưới của kẻ gian hiện trong cổng của cô dâu chú rể.
--  3. Chữ ký khách (client_signed_at / client_signature / client_signed_name)
--     chỉ máy chủ ghi được. Trước đây người sửa được hợp đồng gỡ được dấu "khách
--     đã ký" → sửa giá → đặt lại, lách khoá giá sau khi ký mà nhật ký không ghi.
--     Cổng khách ký bằng service role (auth.uid() rỗng) nên không bị chặn.
--  4. Chấm công thợ: "một dòng đang mở" tính theo (studio, SĐT) thay vì chỉ SĐT
--     — một tài khoản bất kỳ chèn sẵn dòng mở cho SĐT của thợ là thợ không chấm
--     công được ở studio thật.
--  5. desktop_devices: người dùng chỉ ĐỌC (mọi thao tác ghi đã đi qua máy chủ) —
--     chặn tự chèn thiết bị vượt giới hạn 2 máy / gỡ thu hồi.
--  6. Chỉ mục cho các cột trỏ tới photos (xoá album / đồng bộ không còn quét cả
--     bảng cho mỗi ảnh bị xoá) và các tra cứu hay dùng.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Hợp đồng ↔ album cùng studio ─────────────────────────────────────────
create or replace function public.guard_contract_album_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.gallery_album_id is not null or new.selection_album_id is not null)
     and exists (
       select 1
       from public.albums a
       where a.id in (new.gallery_album_id, new.selection_album_id)
         and a.owner_id is distinct from new.owner_id
         -- album do tài khoản nhân viên của chính studio tạo vẫn hợp lệ
         and not exists (
           select 1 from public.profiles p
           where p.id = a.owner_id and p.studio_owner_id = new.owner_id
         )
     ) then
    raise exception 'album_not_in_studio' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_contract_album_owner on public.studio_contracts;
create trigger guard_contract_album_owner
  before insert or update of gallery_album_id, selection_album_id, owner_id on public.studio_contracts
  for each row execute function public.guard_contract_album_owner();

-- ── 2. Thiệp cưới / Love Story ↔ hợp đồng cùng studio ───────────────────────
create or replace function public.guard_linked_contract_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.contract_id is not null and not exists (
    select 1
    from public.studio_contracts c
    where c.id = new.contract_id
      and (
        c.owner_id = new.owner_id
        or exists (select 1 from public.profiles p where p.id = new.owner_id and p.studio_owner_id = c.owner_id)
      )
  ) then
    raise exception 'contract_not_in_studio' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.wedding_invitations') is not null then
    execute 'drop trigger if exists guard_linked_contract_owner on public.wedding_invitations';
    execute 'create trigger guard_linked_contract_owner
               before insert or update of contract_id, owner_id on public.wedding_invitations
               for each row execute function public.guard_linked_contract_owner()';
  end if;
  if to_regclass('public.story_pages') is not null then
    execute 'drop trigger if exists guard_linked_contract_owner on public.story_pages';
    execute 'create trigger guard_linked_contract_owner
               before insert or update of contract_id, owner_id on public.story_pages
               for each row execute function public.guard_linked_contract_owner()';
  end if;
end $$;

-- ── 3. Chữ ký khách: chỉ máy chủ ghi ────────────────────────────────────────
create or replace function public.guard_client_signature()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null
     and not coalesce(public.is_admin(), false)
     and (
       (tg_op = 'INSERT' and (new.client_signed_at is not null
                              or new.client_signature is not null
                              or new.client_signed_name is not null))
       or (tg_op = 'UPDATE' and (new.client_signed_at, new.client_signature, new.client_signed_name)
                                is distinct from
                                (old.client_signed_at, old.client_signature, old.client_signed_name))
     ) then
    raise exception 'client_signature_server_only' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_client_signature on public.studio_contracts;
create trigger guard_client_signature
  before insert or update on public.studio_contracts
  for each row execute function public.guard_client_signature();

-- ── 4. Chấm công: một dòng mở cho mỗi (studio, SĐT) ─────────────────────────
-- Dữ liệu cũ thoả sẵn (đang duy nhất theo SĐT thì cũng duy nhất theo cặp).
do $$
begin
  if to_regclass('public.crew_timesheet') is not null then
    execute 'drop index if exists public.crew_timesheet_one_open_idx';
    execute 'create unique index if not exists crew_timesheet_one_open_idx
               on public.crew_timesheet (owner_id, phone) where ended_at is null';
  end if;
end $$;

-- ── 5. desktop_devices: chỉ đọc với người dùng ──────────────────────────────
drop policy if exists desktop_devices_owner on public.desktop_devices;
create policy desktop_devices_owner on public.desktop_devices
  for select using (owner_id = auth.uid() or public.is_admin());

-- ── 6. Chỉ mục ──────────────────────────────────────────────────────────────
-- Không dùng CONCURRENTLY: SQL Editor / bước tự chạy SQL chạy cả file trong một
-- transaction. Các bảng này dựng chỉ mục trong vài giây.
do $$
declare
  spec text[];
begin
  foreach spec slice 1 in array array[
    array['public.selections',         'create index if not exists selections_photo_idx on public.selections (photo_id)'],
    array['public.dislikes',           'create index if not exists dislikes_photo_idx on public.dislikes (photo_id)'],
    array['public.print_picks',        'create index if not exists print_picks_photo_idx on public.print_picks (photo_id)'],
    array['public.album_photo_people', 'create index if not exists album_photo_people_photo_idx on public.album_photo_people (photo_id)'],
    array['public.album_people',       'create index if not exists album_people_cover_photo_idx on public.album_people (cover_photo_id) where cover_photo_id is not null'],
    array['public.photos',             'create index if not exists photos_source_idx on public.photos (source_id) where source_id is not null'],
    array['public.studio_contracts',   'create index if not exists studio_contracts_selection_album_idx on public.studio_contracts (selection_album_id) where selection_album_id is not null'],
    array['public.studio_contracts',   'create index if not exists studio_contracts_gallery_album_idx on public.studio_contracts (gallery_album_id) where gallery_album_id is not null'],
    array['public.studio_events',      'create index if not exists studio_events_contract_idx on public.studio_events (contract_id) where contract_id is not null'],
    array['public.studio_quotes',      'create index if not exists studio_quotes_contract_idx on public.studio_quotes (contract_id) where contract_id is not null']
  ]
  loop
    if to_regclass(spec[1]) is not null then
      execute spec[2];
    end if;
  end loop;
end $$;
