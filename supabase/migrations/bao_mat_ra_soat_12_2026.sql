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
