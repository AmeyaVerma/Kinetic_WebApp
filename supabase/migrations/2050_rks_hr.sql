-- 2050 · RKS HR tab (19 Dec, Ameya: "add a hr tab below the master data, it should have People and salary, employeement agreement etc.
-- the absent + present days with a calender for every month to mark days as absent or present or half day, salary will be calculated here
-- and shown as paid with the transaction matching. it can also have the add people and kyc").
--
-- RKS only. Kinetic and Fedrex are not touched. Nothing is written to Zoho and no money moves.
-- Who (Ameya 19 Dec: "admin + chitra ma'am"): an Admin of the RKS company, and whoever holds the new RKS box hr.rks.use, given here
-- to Chitra Lad only. public.rks_salary_ok (SQL 1103) now means exactly that, so salary, pay, advances, people's KYC files and the
-- people-files bucket open to her too; she can also read the employee records and the KYC of people with a login (read only: approving or
-- returning a KYC stays Admin only, as today). Bank lines stay with those who can see the bank (Admin, or fin.bank.view): matching a
-- salary to a bank line needs both. Permissions, role changes, password resets and portal logins stay Admin only.
--
--   0. The box pair hr.rks.view / hr.rks.use (RKS only) and Chitra's grant.
--   1. rks_attendance   one mark per person per day: present, absent or half day. A day with no mark is not counted against pay.
--   2. rks_agreements   employment papers on a person (offer letter, appointment letter, employment agreement, NDA, other), with dates,
--                       notice days and the signed file in the private 'people-files' bucket (<company>/<employee>/agreement-...).
--                       Never deleted: "Remove" marks it removed with a reason.
--   3. Salary from attendance: rks_salary_refresh counts the month's marks. When a person has any mark in the month, their unpaid days
--      are absent days + half of the half days (a day's pay = monthly salary / days in the month, as before). A person with no marks keeps
--      the unpaid days typed on the run, as before.
--   4. Salary paid through the bank match (2010): a money-out bank line can be matched to a salary line (kind 'salary'). Once the matched
--      amount covers the net pay, the line is paid ("via bank"); removing the match takes "paid" off again. Matching needs the HR rule and
--      the bank lines (an Admin); people who only hold the staff bank box cannot touch a salary match. On the Bank screen a salary match reads
--      "Salary, <month>" with no name.
-- Undo: 2050_undo.sql.

begin;

-- 0. who --------------------------------------------------------------------------------------------------------------------------
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('hr.rks.view', 'rks', 'HR', 'HR: people, KYC, agreements, attendance and salary: see', 'view', null, 4200),
  ('hr.rks.use',  'rks', 'HR', 'HR: add people, mark attendance, record agreements, run salary: do', 'use', 'hr.rks.view', 4201)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, case when c.kind = 'view' then 'page' else 'button' end, false, true, c.requires, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key in ('hr.rks.view', 'hr.rks.use') and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

-- Ameya (19 Dec): "admin + chitra ma'am". Chitra Lad, at RKS only.
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id, '0137b53c-1264-43df-82ca-938a564fc977'::uuid, k.key, '2050: Ameya, HR for Chitra'
  from public.tenants t cross join (values ('hr.rks.view'), ('hr.rks.use')) k(key)
 where public.is_rks_tenant(t.id)
   and exists (select 1 from public.memberships m where m.tenant_id = t.id and m.user_id = '0137b53c-1264-43df-82ca-938a564fc977'::uuid)
   and not exists (select 1 from public.access_grants x where x.tenant_id = t.id and x.user_id = '0137b53c-1264-43df-82ca-938a564fc977'::uuid and x.key = k.key);

-- The one HR rule (1103 was an Admin only): an Admin, or the box hr.rks.use, in an RKS company, in that company.
create or replace function public.rks_salary_ok(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(p_tenant = public.auth_tenant_id() and public.is_rks_tenant(p_tenant) and (public.is_admin() or public.can('hr.rks.use')), false)
$$;
revoke all on function public.rks_salary_ok(uuid) from public, anon;
grant execute on function public.rks_salary_ok(uuid) to authenticated;

-- Employee records: read and write for the HR rule (the restrictive RKS read rule gains the same clause).
drop policy if exists "rks_employees_read" on public.employees;
create policy "rks_employees_read" on public.employees as restrictive for select
  using ((not public.ff_rules_tenant(tenant_id)) or (select (public.is_admin() or public.can('hr.employees.view'))) or public.rks_salary_ok(tenant_id));
drop policy if exists "rks hr read employees" on public.employees;
create policy "rks hr read employees" on public.employees for select to authenticated using (public.rks_salary_ok(tenant_id));
drop policy if exists "rks hr write employees" on public.employees;
create policy "rks hr write employees" on public.employees for all to authenticated using (public.rks_salary_ok(tenant_id)) with check (public.rks_salary_ok(tenant_id));

-- KYC of people with a login: read only for the HR rule (deciding stays Admin only in kyc_decide / kyc_decide_change).
drop policy if exists "kyc read rks hr" on public.employee_kyc;
create policy "kyc read rks hr" on public.employee_kyc for select to authenticated using (public.rks_salary_ok(tenant_id));
drop policy if exists "kyc files read rks hr" on public.employee_kyc_files;
create policy "kyc files read rks hr" on public.employee_kyc_files for select to authenticated using (public.rks_salary_ok(tenant_id));
drop policy if exists "kyc change requests read rks hr" on public.employee_kyc_change_requests;
create policy "kyc change requests read rks hr" on public.employee_kyc_change_requests for select to authenticated using (public.rks_salary_ok(tenant_id));
drop policy if exists "kyc files read rks hr" on storage.objects;
create policy "kyc files read rks hr" on storage.objects for select to authenticated
  using (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.rks_salary_ok(public.auth_tenant_id()));

-- The HR People list (access_people is Admin only and also feeds Permissions; this one has no ticks in it).
create or replace function public.rks_hr_people()
returns table (user_id uuid, name text, email text, role text, status text, last_sign_in timestamptz, kyc_status text, username text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.rks_salary_ok(public.auth_tenant_id()) then raise exception 'Only an Admin or HR can see this.' using errcode = 'insufficient_privilege'; end if;
  return query
    select m.user_id, p.name, p.email, m.role, p.status, u.last_sign_in_at, k.status, p.username
      from public.memberships m
      join public.profiles p on p.id = m.user_id
      left join auth.users u on u.id = m.user_id
      left join public.employee_kyc k on k.user_id = m.user_id and k.tenant_id = m.tenant_id
     where m.tenant_id = public.auth_tenant_id() and m.role not in ('customer', 'agent')
     order by p.name;
end $$;
revoke all on function public.rks_hr_people() from public, anon;
grant execute on function public.rks_hr_people() to authenticated;

-- 1. attendance -------------------------------------------------------------------------------------------------------------------
create table if not exists public.rks_attendance (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id() references public.tenants(id),
  employee_id     text not null references public.employees(id) on delete cascade,
  day             date not null,
  status          text not null check (status in ('present', 'absent', 'half')),
  note            text,
  marked_by       uuid default auth.uid(),
  marked_by_name  text,
  marked_at       timestamptz not null default now(),
  unique (tenant_id, employee_id, day)
);
create index if not exists rks_attendance_month_idx on public.rks_attendance (tenant_id, day);

-- 2. agreements -------------------------------------------------------------------------------------------------------------------
create table if not exists public.rks_agreements (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id() references public.tenants(id),
  employee_id     text not null references public.employees(id) on delete cascade,
  kind            text not null default 'Employment agreement'
                    check (kind in ('Offer letter', 'Appointment letter', 'Employment agreement', 'NDA', 'Increment letter', 'Other')),
  designation     text,
  start_date      date,
  end_date        date,
  probation_end   date,
  notice_days     int check (notice_days is null or notice_days between 0 and 365),
  signed_on       date,
  file_name       text,
  storage_path    text,
  note            text,
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  removed_at      timestamptz,
  remove_reason   text,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index if not exists rks_agreements_emp_idx on public.rks_agreements (employee_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['rks_attendance', 'rks_agreements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admin only %1$s" on public.%1$I', t);
    execute format('create policy "admin only %1$s" on public.%1$I for all to authenticated using (public.rks_salary_ok(tenant_id)) with check (public.rks_salary_ok(tenant_id))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
-- agreements are never deleted from the screen (Remove marks them).

-- 3. salary lines remember where the unpaid days came from and how the line was paid -------------------------------------------------
alter table public.rks_salary_lines add column if not exists absent_days numeric(5,1) not null default 0;
alter table public.rks_salary_lines add column if not exists half_days numeric(5,1) not null default 0;
alter table public.rks_salary_lines add column if not exists from_attendance boolean not null default false;
alter table public.rks_salary_lines add column if not exists paid_via text check (paid_via is null or paid_via in ('hand', 'bank'));

-- Same as 1103, plus attendance: when the person has any mark in the month, unpaid days = absent + half of the half days.
create or replace function public.rks_salary_refresh(p_run uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r public.rks_salary_runs%rowtype; v_first date; v_last date; v_days int; n int := 0; e record; v_adv numeric; v_leave numeric; v_gross numeric; v_ded numeric;
        v_abs numeric; v_half numeric; v_marks int; v_from boolean;
begin
  select * into r from public.rks_salary_runs where id = p_run;
  if not found or not public.rks_salary_ok(r.tenant_id) then raise exception 'Only an Admin or HR can run salary.' using errcode = 'insufficient_privilege'; end if;
  v_first := to_date(r.month || '-01', 'YYYY-MM-DD');
  v_last := (v_first + interval '1 month - 1 day')::date;
  v_days := extract(day from v_last)::int;
  for e in
    select x.id, p.monthly_inr as monthly
      from public.employees x join public.rks_people_pay p on p.employee_id = x.id
     where x.tenant_id = r.tenant_id and p.monthly_inr > 0 and coalesce(x.status, 'Active') not in ('Exited', 'Inactive', 'Suspended')
  loop
    if exists (select 1 from public.rks_salary_lines l where l.run_id = p_run and l.employee_id = e.id and l.paid_at is not null) then continue; end if;
    -- advances: the ones this run already took plus the open ones up to the month end
    update public.rks_salary_advances set recovered_month = r.month
     where tenant_id = r.tenant_id and employee_id = e.id and recovered_month is null and given_on <= v_last;
    select coalesce(sum(amount_inr), 0) into v_adv from public.rks_salary_advances where tenant_id = r.tenant_id and employee_id = e.id and recovered_month = r.month;
    select count(*), count(*) filter (where status = 'absent'), count(*) filter (where status = 'half')
      into v_marks, v_abs, v_half
      from public.rks_attendance a where a.tenant_id = r.tenant_id and a.employee_id = e.id and a.day between v_first and v_last;
    v_from := v_marks > 0;
    if v_from then
      v_leave := v_abs + v_half * 0.5;
    else
      select coalesce((select leave_days from public.rks_salary_lines where run_id = p_run and employee_id = e.id), 0) into v_leave;
      v_abs := 0; v_half := 0;
    end if;
    v_gross := e.monthly;
    v_ded := least(round(v_gross / v_days * v_leave, 2), v_gross);
    insert into public.rks_salary_lines (tenant_id, run_id, employee_id, gross_inr, leave_days, leave_deduct_inr, advance_deduct_inr, net_inr,
                                         absent_days, half_days, from_attendance, updated_at)
    values (r.tenant_id, p_run, e.id, v_gross, v_leave, v_ded, least(v_adv, greatest(v_gross - v_ded, 0)), greatest(v_gross - v_ded - v_adv, 0),
            v_abs, v_half, v_from, now())
    on conflict (run_id, employee_id) do update
      set gross_inr = excluded.gross_inr, leave_days = excluded.leave_days, leave_deduct_inr = excluded.leave_deduct_inr,
          advance_deduct_inr = excluded.advance_deduct_inr, net_inr = excluded.net_inr, absent_days = excluded.absent_days,
          half_days = excluded.half_days, from_attendance = excluded.from_attendance, updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.rks_salary_refresh(uuid) from public, anon;
grant execute on function public.rks_salary_refresh(uuid) to authenticated;

-- Mark a whole range of days for one person at once (the calendar's "mark the rest present" and drag), or clear them (p_status null).
create or replace function public.rks_attendance_set(p_employee text, p_days date[], p_status text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_me text; n int;
begin
  if not public.rks_salary_ok(v_t) then raise exception 'Only an Admin or HR can mark attendance.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.employees where id = p_employee and tenant_id = v_t) then raise exception 'That person is not in this company.' using errcode = 'no_data_found'; end if;
  if p_status is not null and p_status not in ('present', 'absent', 'half') then raise exception 'Pick present, absent or half day.' using errcode = 'restrict_violation'; end if;
  if coalesce(array_length(p_days, 1), 0) = 0 then return 0; end if;
  if coalesce(array_length(p_days, 1), 0) > 62 then raise exception 'Mark at most two months at a time.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from unnest(p_days) d where d > current_date + 31) then raise exception 'That day is too far ahead.' using errcode = 'restrict_violation'; end if;
  -- a day inside a month whose salary line is already paid stays as it is
  if exists (select 1 from unnest(p_days) d join public.rks_salary_runs r on r.tenant_id = v_t and r.month = to_char(d, 'YYYY-MM')
              join public.rks_salary_lines l on l.run_id = r.id and l.employee_id = p_employee and l.paid_at is not null) then
    raise exception 'That month''s salary is already marked paid for this person, so its attendance is locked. Take "paid" off first.' using errcode = 'restrict_violation';
  end if;
  if p_status is null then
    delete from public.rks_attendance where tenant_id = v_t and employee_id = p_employee and day = any (p_days);
    get diagnostics n = row_count;
    return n;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.rks_attendance (tenant_id, employee_id, day, status, marked_by, marked_by_name, marked_at)
  select v_t, p_employee, d, p_status, auth.uid(), v_me, now() from (select distinct unnest(p_days) as d) x
  on conflict (tenant_id, employee_id, day) do update set status = excluded.status, marked_by = excluded.marked_by, marked_by_name = excluded.marked_by_name, marked_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.rks_attendance_set(text, date[], text) from public, anon;
grant execute on function public.rks_attendance_set(text, date[], text) to authenticated;

-- 4. salary through the bank match -------------------------------------------------------------------------------------------------
alter table public.bank_txn_links add column if not exists salary_line_id uuid references public.rks_salary_lines(id) on delete set null;
alter table public.bank_txn_links drop constraint if exists bank_txn_links_kind_check;
alter table public.bank_txn_links add constraint bank_txn_links_kind_check check (kind in ('receipt', 'booking', 'bill', 'salary'));
alter table public.bank_txn_links drop constraint if exists bank_txn_links_salary_check;
alter table public.bank_txn_links add constraint bank_txn_links_salary_check check (kind <> 'salary' or direction = 'out');
create index if not exists bank_txn_links_salary on public.bank_txn_links (salary_line_id) where removed_at is null and salary_line_id is not null;

-- What is matched so far on a salary line.
create or replace function public._rks_salary_matched(p_line uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.amount), 0) from public.bank_txn_links l where l.salary_line_id = p_line and l.kind = 'salary' and l.removed_at is null
$$;
revoke all on function public._rks_salary_matched(uuid) from public, anon, authenticated;

-- Money-out bank lines with something free, best first for this salary line (last 120 days, rupees only).
create or replace function public.rks_salary_bank_lines(p_line uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l public.rks_salary_lines; v_month text; v_first date; v_key text; v_left numeric;
begin
  select * into l from public.rks_salary_lines where id = p_line;
  if not found or not public.rks_salary_ok(l.tenant_id) or not public.bank_match_can() then
    raise exception 'Matching a salary to the bank needs HR and the bank lines (an Admin).' using errcode = 'insufficient_privilege';
  end if;
  select r.month into v_month from public.rks_salary_runs r where r.id = l.run_id;
  v_first := to_date(v_month || '-01', 'YYYY-MM-DD');
  select public._bank_name_key(e.name) into v_key from public.employees e where e.id = l.employee_id;
  v_left := round(l.net_inr - public._rks_salary_matched(l.id), 2);
  return jsonb_build_object('left', v_left, 'lines', coalesce((
    select jsonb_agg(jsonb_build_object('txn_id', x.txn_id, 'date', x.date, 'amount', x.amount, 'left', x.free, 'payee', x.payee,
             'description', x.description, 'reference', x.reference, 'score', x.score,
             'reasons', concat_ws('; ', case when abs(x.free - v_left) <= 1 then 'amount equals the net pay' end,
                                        case when x.name_hit then 'name in the bank text' end)) order by x.score desc, x.date desc)
      from (select t.*, public._bank_txn_left(t.tenant_id, t.txn_id) as free,
                   (v_key is not null and position(' ' || v_key || ' ' in ' ' || upper(regexp_replace(t.payee || ' ' || t.description, '[^A-Za-z]', ' ', 'g')) || ' ') > 0) as name_hit,
                   (case when abs(public._bank_txn_left(t.tenant_id, t.txn_id) - v_left) <= 1 then 50 else 0 end
                    + case when v_key is not null and position(' ' || v_key || ' ' in ' ' || upper(regexp_replace(t.payee || ' ' || t.description, '[^A-Za-z]', ' ', 'g')) || ' ') > 0 then 30 else 0 end
                    + case when t.date between v_first and (v_first + interval '1 month 15 days')::date then 10 else 0 end) as score
              from public.zoho_bank_txns t
             where t.tenant_id = l.tenant_id and t.removed_at is null and t.direction = 'out' and coalesce(nullif(t.currency, ''), 'INR') = 'INR'
               and t.date >= current_date - 120) x
     where x.free > 0.005), '[]'::jsonb));
end $$;
revoke all on function public.rks_salary_bank_lines(uuid) from public, anon;
grant execute on function public.rks_salary_bank_lines(uuid) to authenticated;

-- Match a money-out bank line (or part of it) to a salary line. The trigger below marks the line paid once the net pay is covered.
create or replace function public.rks_salary_match_bank(p_line uuid, p_txn text, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.rks_salary_lines; t public.zoho_bank_txns; v_month text; v_me text; v_id uuid;
begin
  select * into l from public.rks_salary_lines where id = p_line for update;
  if not found or not public.rks_salary_ok(l.tenant_id) then raise exception 'Only an Admin or HR can match a salary.' using errcode = 'insufficient_privilege'; end if;
  if l.paid_at is not null and l.paid_via = 'hand' then raise exception 'This salary is already marked paid by hand. Take "paid" off first.' using errcode = 'restrict_violation'; end if;
  t := public._bank_take(p_txn, p_amount);
  if t.direction <> 'out' then raise exception 'Only money out can pay a salary.' using errcode = 'restrict_violation'; end if;
  if coalesce(nullif(t.currency, ''), 'INR') <> 'INR' then raise exception 'Salary is paid in rupees; that bank line is in %.', t.currency using errcode = 'restrict_violation'; end if;
  if public._rks_salary_matched(l.id) + p_amount > l.net_inr + 0.01 then
    raise exception 'That is more than is left of the net pay (%).', to_char(greatest(l.net_inr - public._rks_salary_matched(l.id), 0), 'FM99999999990.00') using errcode = 'restrict_violation';
  end if;
  select r.month into v_month from public.rks_salary_runs r where r.id = l.run_id;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, salary_line_id, doc_no, party, created_by_name)
  values (t.tenant_id, t.txn_id, 'out', 'salary', p_amount, l.id, 'Salary ' || to_char(to_date(v_month || '-01', 'YYYY-MM-DD'), 'Mon YYYY'), 'Salary', coalesce(v_me, 'Admin'))
  returning id into v_id;
  return jsonb_build_object('link', v_id, 'left', public._bank_txn_left(t.tenant_id, t.txn_id), 'paid', (select paid_at is not null from public.rks_salary_lines where id = l.id));
end $$;
revoke all on function public.rks_salary_match_bank(uuid, text, numeric) from public, anon;
grant execute on function public.rks_salary_match_bank(uuid, text, numeric) to authenticated;

-- The bank matches on a run's lines, for the Salary tab.
create or replace function public.rks_salary_bank_links(p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid;
begin
  select tenant_id into v_t from public.rks_salary_runs where id = p_run;
  if v_t is null or not public.rks_salary_ok(v_t) then raise exception 'Only an Admin or HR can see salary.' using errcode = 'insufficient_privilege'; end if;
  -- the bank line's payee and reference only for people who can see bank lines
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'line_id', k.salary_line_id, 'amount', k.amount, 'date', t.date,
                    'txn_id', case when public.bank_match_can() then k.txn_id end,
                    'payee', case when public.bank_match_can() then t.payee end, 'reference', case when public.bank_match_can() then t.reference end,
                    'by', k.created_by_name, 'at', k.created_at) order by k.created_at)
                     from public.bank_txn_links k join public.rks_salary_lines l on l.id = k.salary_line_id
                     left join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id
                    where l.run_id = p_run and k.kind = 'salary' and k.removed_at is null), '[]'::jsonb);
end $$;
revoke all on function public.rks_salary_bank_links(uuid) from public, anon;
grant execute on function public.rks_salary_bank_links(uuid) to authenticated;

-- A salary match can only be made or removed under the HR rule (bank_unlink alone lets the staff bank box unmatch other kinds).
create or replace function public._rks_salary_link_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.kind = 'salary') or (tg_op = 'UPDATE' and old.kind = 'salary') then
    if not public.rks_salary_ok(coalesce(new.tenant_id, old.tenant_id)) then
      raise exception 'Only an Admin or HR can change a salary match.' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;
revoke all on function public._rks_salary_link_guard() from public, anon, authenticated;
drop trigger if exists bank_txn_links_salary_guard on public.bank_txn_links;
create trigger bank_txn_links_salary_guard before insert or update on public.bank_txn_links
  for each row execute function public._rks_salary_link_guard();

-- Paid follows the matches: covered -> paid via bank; a match removed -> "paid" comes off (only if it was paid via bank).
create or replace function public._rks_salary_link_follow() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_line uuid := coalesce(new.salary_line_id, old.salary_line_id); v_net numeric; v_m numeric;
begin
  if coalesce(new.kind, old.kind) <> 'salary' or v_line is null then return null; end if;
  select net_inr into v_net from public.rks_salary_lines where id = v_line;
  if v_net is null then return null; end if;
  v_m := public._rks_salary_matched(v_line);
  if v_m >= v_net - 1 and v_m > 0 then
    update public.rks_salary_lines set paid_at = coalesce(paid_at, now()), paid_by = coalesce(paid_by, auth.uid()), paid_via = coalesce(paid_via, 'bank'), updated_at = now()
     where id = v_line and paid_at is null;
  else
    update public.rks_salary_lines set paid_at = null, paid_by = null, paid_via = null, updated_at = now() where id = v_line and paid_via = 'bank';
  end if;
  return null;
end $$;
revoke all on function public._rks_salary_link_follow() from public, anon, authenticated;
drop trigger if exists bank_txn_links_salary_follow on public.bank_txn_links;
create trigger bank_txn_links_salary_follow after insert or update on public.bank_txn_links
  for each row execute function public._rks_salary_link_follow();

commit;
