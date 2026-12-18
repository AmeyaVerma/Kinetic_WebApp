-- RKS final A (People and salary, decisions 253-268). RKS only, Admin only.
-- People holds every employee, with or without an ERP login (public.employees, as before; a person without a login is an employees row
-- whose data->>'platformRole' is 'none'). This file adds what salary needs:
--   rks_people_pay      monthly amount, pay day and bank details on record, one row per person
--   rks_people_docs     KYC uploads for people without a login (PAN, Aadhaar, driving licence, bank proof, photo), files in the private
--                       'people-files' bucket under <company id>/<employee id>/
--   rks_salary_advances advances given; each is taken out of the next salary run (recovered_month is filled when it is)
--   rks_salary_runs     one run per month
--   rks_salary_lines    one line per person per run: gross, unpaid leave days and their deduction, advance taken out, net, Mark paid.
-- Nothing here moves money: "Mark paid" only records that the salary was paid outside the ERP.
-- Safe to run again.

-- who may touch salary: an Admin of an RKS company, in that company
create or replace function public.rks_salary_ok(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_tenant = public.auth_tenant_id() and public.is_admin() and public.is_rks_tenant(p_tenant)
$$;
revoke all on function public.rks_salary_ok(uuid) from public, anon;
grant execute on function public.rks_salary_ok(uuid) to authenticated;

create table if not exists public.rks_people_pay (
  employee_id     text primary key references public.employees(id) on delete cascade,
  tenant_id       uuid not null default public.auth_tenant_id(),
  monthly_inr     numeric(12,2) not null default 0 check (monthly_inr >= 0),
  pay_day         int not null default 1 check (pay_day between 1 and 31),
  bank_name       text,
  account_holder  text,
  account_no      text,
  ifsc            text,
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid()
);

create table if not exists public.rks_people_docs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  employee_id   text not null references public.employees(id) on delete cascade,
  kind          text not null check (kind in ('PAN', 'AADHAAR', 'DRIVING_LICENCE', 'BANK', 'PHOTO', 'OTHER')),
  file_name     text not null,
  storage_path  text not null,
  uploaded_at   timestamptz not null default now(),
  uploaded_by   uuid default auth.uid()
);
create index if not exists rks_people_docs_emp_idx on public.rks_people_docs (employee_id, uploaded_at desc);

create table if not exists public.rks_salary_advances (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null default public.auth_tenant_id(),
  employee_id      text not null references public.employees(id) on delete cascade,
  amount_inr       numeric(12,2) not null check (amount_inr > 0),
  given_on         date not null default current_date,
  note             text,
  recovered_month  text,           -- 'YYYY-MM' of the salary run that took it out; null while open
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid()
);
create index if not exists rks_salary_advances_emp_idx on public.rks_salary_advances (employee_id, given_on);

create table if not exists public.rks_salary_runs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.auth_tenant_id(),
  month       text not null check (month ~ '^\d{4}-\d{2}$'),
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  unique (tenant_id, month)
);

create table if not exists public.rks_salary_lines (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null default public.auth_tenant_id(),
  run_id             uuid not null references public.rks_salary_runs(id) on delete cascade,
  employee_id        text not null references public.employees(id) on delete cascade,
  gross_inr          numeric(12,2) not null default 0,
  leave_days         numeric(5,1) not null default 0 check (leave_days >= 0),
  leave_deduct_inr   numeric(12,2) not null default 0,
  advance_deduct_inr numeric(12,2) not null default 0,
  net_inr            numeric(12,2) not null default 0,
  paid_at            timestamptz,
  paid_by            uuid,
  updated_at         timestamptz not null default now(),
  unique (run_id, employee_id)
);

do $$
declare t text;
begin
  foreach t in array array['rks_people_pay', 'rks_people_docs', 'rks_salary_advances', 'rks_salary_runs', 'rks_salary_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "admin only %1$s" on public.%1$I', t);
    execute format('create policy "admin only %1$s" on public.%1$I for all to authenticated using (public.rks_salary_ok(tenant_id)) with check (public.rks_salary_ok(tenant_id))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Recompute a run's lines from the pay on record, the leave days already entered and the open advances. Lines already marked paid
-- are left alone. Open advances given on or before the last day of the month are taken out of this run and marked with its month.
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
    -- advances: the ones this run already took plus the open ones up to the month end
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
revoke all on function public.rks_salary_refresh(uuid) from public, anon;
grant execute on function public.rks_salary_refresh(uuid) to authenticated;

-- private bucket for KYC files of people without a login
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('people-files', 'people-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;

drop policy if exists "people-files admin read" on storage.objects;
create policy "people-files admin read" on storage.objects for select to authenticated
  using (bucket_id = 'people-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.rks_salary_ok(public.auth_tenant_id()));
drop policy if exists "people-files admin insert" on storage.objects;
create policy "people-files admin insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'people-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and public.rks_salary_ok(public.auth_tenant_id()));
-- no update or delete rule: an uploaded file stays; a newer upload of the same kind shows first
