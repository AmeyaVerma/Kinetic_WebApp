-- Undo 2050 (RKS HR tab). Attendance and agreements are dropped with their rows; files in people-files stay in the bucket.
-- Salary matches to the bank are marked removed first (the lines' "paid via bank" comes off), then the column and kind go back.
begin;
drop trigger if exists bank_txn_links_salary_follow on public.bank_txn_links;
drop trigger if exists bank_txn_links_salary_guard on public.bank_txn_links;
update public.rks_salary_lines set paid_at = null, paid_by = null where paid_via = 'bank';
delete from public.bank_txn_links where kind = 'salary';
alter table public.bank_txn_links drop constraint if exists bank_txn_links_salary_check;
alter table public.bank_txn_links drop constraint if exists bank_txn_links_kind_check;
alter table public.bank_txn_links add constraint bank_txn_links_kind_check check (kind in ('receipt', 'booking', 'bill'));
drop index if exists public.bank_txn_links_salary;
alter table public.bank_txn_links drop column if exists salary_line_id;
drop function if exists public._rks_salary_link_follow();
drop function if exists public._rks_salary_link_guard();
drop function if exists public.rks_salary_bank_links(uuid);
drop function if exists public.rks_salary_match_bank(uuid, text, numeric);
drop function if exists public.rks_salary_bank_lines(uuid);
drop function if exists public._rks_salary_matched(uuid);
drop function if exists public.rks_attendance_set(text, date[], text);
drop function if exists public.rks_hr_people();
drop table if exists public.rks_attendance;
drop table if exists public.rks_agreements;
alter table public.rks_salary_lines drop column if exists absent_days, drop column if exists half_days,
  drop column if exists from_attendance, drop column if exists paid_via;

-- rks_salary_refresh as in 1103
create or replace function public.rks_salary_refresh(p_run uuid) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare r public.rks_salary_runs%rowtype; v_last date; v_days int; n int := 0; e record; v_adv numeric; v_leave numeric; v_gross numeric; v_ded numeric;
begin
  select * into r from public.rks_salary_runs where id = p_run;
  if not found or not public.rks_salary_ok(r.tenant_id) then raise exception 'Only an Admin can run salary.' using errcode = 'insufficient_privilege'; end if;
  v_last := (to_date(r.month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  v_days := extract(day from v_last)::int;
  for e in
    select x.id, p.monthly_inr as monthly
      from public.employees x join public.rks_people_pay p on p.employee_id = x.id
     where x.tenant_id = r.tenant_id and p.monthly_inr > 0 and coalesce(x.status, 'Active') not in ('Exited', 'Inactive', 'Suspended')
  loop
    if exists (select 1 from public.rks_salary_lines l where l.run_id = p_run and l.employee_id = e.id and l.paid_at is not null) then continue; end if;
    update public.rks_salary_advances set recovered_month = r.month
     where tenant_id = r.tenant_id and employee_id = e.id and recovered_month is null and given_on <= v_last;
    select coalesce(sum(amount_inr), 0) into v_adv from public.rks_salary_advances where tenant_id = r.tenant_id and employee_id = e.id and recovered_month = r.month;
    select coalesce((select leave_days from public.rks_salary_lines where run_id = p_run and employee_id = e.id), 0) into v_leave;
    v_gross := e.monthly;
    v_ded := round(v_gross / v_days * v_leave, 2);
    insert into public.rks_salary_lines (tenant_id, run_id, employee_id, gross_inr, leave_days, leave_deduct_inr, advance_deduct_inr, net_inr, updated_at)
    values (r.tenant_id, p_run, e.id, v_gross, v_leave, v_ded, least(v_adv, greatest(v_gross - v_ded, 0)), greatest(v_gross - v_ded - v_adv, 0), now())
    on conflict (run_id, employee_id) do update
      set gross_inr = excluded.gross_inr, leave_deduct_inr = excluded.leave_deduct_inr, advance_deduct_inr = excluded.advance_deduct_inr,
          net_inr = excluded.net_inr, updated_at = now();
    n := n + 1;
  end loop;
  return n;
end $$;

-- rks_salary_ok back to Admin only (1103), the HR read rules removed, the restrictive employees rule as before
create or replace function public.rks_salary_ok(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_tenant = public.auth_tenant_id() and public.is_admin() and public.is_rks_tenant(p_tenant)
$$;
drop policy if exists "rks hr read employees" on public.employees;
drop policy if exists "rks hr write employees" on public.employees;
drop policy if exists "rks_employees_read" on public.employees;
create policy "rks_employees_read" on public.employees as restrictive for select
  using ((not public.ff_rules_tenant(tenant_id)) or (select (public.is_admin() or public.can('hr.employees.view'))));
drop policy if exists "kyc read rks hr" on public.employee_kyc;
drop policy if exists "kyc files read rks hr" on public.employee_kyc_files;
drop policy if exists "kyc change requests read rks hr" on public.employee_kyc_change_requests;
drop policy if exists "kyc files read rks hr" on storage.objects;
delete from public.access_grants where key in ('hr.rks.view', 'hr.rks.use');
delete from public.access_items where key in ('hr.rks.view', 'hr.rks.use');
delete from public.access_catalogue where key in ('hr.rks.view', 'hr.rks.use');
commit;
