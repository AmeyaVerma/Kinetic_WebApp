-- Phase 6: MNR repair jobs and HR made real (REQ-157, 161, 024).
-- Each record is stored whole (data jsonb) next to the few columns the rules and
-- lists need, so the screens keep behaving exactly as before while the data now
-- survives a refresh and is per company.
--   MNR jobs:     read by MNR-readers, written by Admin and MNR (can_write_mnr)
--   Employees and leave: read by Admin, HR, Finance; written by Admin, HR
--   Pay (salary) and payroll runs: Admin and HR only, in SQL

create or replace function public.can_read_hr() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','hr','finance')
$$;
create or replace function public.can_write_hr() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','hr')
$$;
revoke all on function public.can_read_hr(), public.can_write_hr() from public, anon;
grant execute on function public.can_read_hr(), public.can_write_hr() to authenticated;

create table if not exists public.mnr_jobs (
  id           text primary key,
  tenant_id    uuid not null default public.auth_tenant_id(),
  container_no text,
  stage        text,
  data         jsonb not null,
  updated_at   timestamptz not null default now()
);
create index if not exists mnr_jobs_tenant_idx on public.mnr_jobs (tenant_id, container_no);

create table if not exists public.employees (
  id         text primary key,
  tenant_id  uuid not null default public.auth_tenant_id(),
  code       text,
  name       text,
  email      text,
  status     text,
  data       jsonb not null,           -- everything except salary
  updated_at timestamptz not null default now()
);
create unique index if not exists employees_code_idx on public.employees (tenant_id, code) where code is not null;

create table if not exists public.employee_pay (
  employee_id        text primary key references public.employees(id) on delete cascade,
  tenant_id          uuid not null default public.auth_tenant_id(),
  salary_monthly_inr numeric not null default 0,
  updated_at         timestamptz not null default now()
);

create table if not exists public.leave_requests (
  id          text primary key,
  tenant_id   uuid not null default public.auth_tenant_id(),
  employee_id text,
  status      text,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.payroll_runs (
  id         text primary key,
  tenant_id  uuid not null default public.auth_tenant_id(),
  month      text,
  status     text,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

do $$
declare t text; r text; w text;
begin
  for t, r, w in select * from (values
    ('mnr_jobs',       'public.can_read_mnr()', 'public.can_write_mnr()'),
    ('employees',      'public.can_read_hr()',  'public.can_write_hr()'),
    ('leave_requests', 'public.can_read_hr()',  'public.can_write_hr()'),
    ('employee_pay',   'public.can_write_hr()', 'public.can_write_hr()'),
    ('payroll_runs',   'public.can_write_hr()', 'public.can_write_hr()')
  ) as v(t, r, w) loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (tenant_id = public.auth_tenant_id() and %2$s)', t, r);
    execute format('drop policy if exists "write %1$s" on public.%1$I', t);
    execute format('create policy "write %1$s" on public.%1$I for all to authenticated using (tenant_id = public.auth_tenant_id() and %2$s) with check (tenant_id = public.auth_tenant_id() and %2$s)', t, w);
  end loop;
end $$;

-- These tables use text ids, so the uuid-keyed audit_log trigger is not attached; every record
-- carries updated_at, and the store logs each action in the activity trail.

-- H11: when an employee exits, their login is switched off and every session ends.
create or replace function public.end_employee_access(p_email text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; n int := 0;
begin
  if not public.can_write_hr() then raise exception 'Only HR or Admin can end an employee''s access.' using errcode = 'insufficient_privilege'; end if;
  for v_uid in select p.id from public.profiles p where lower(p.email) = lower(trim(p_email)) and p.id <> auth.uid() loop
    update public.profiles set status = 'Suspended' where id = v_uid;
    delete from auth.refresh_tokens where user_id = v_uid::text;
    delete from auth.sessions where user_id = v_uid;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.end_employee_access(text) from public, anon;
grant execute on function public.end_employee_access(text) to authenticated;
