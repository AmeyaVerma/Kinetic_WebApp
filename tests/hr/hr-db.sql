do $$ begin create role authenticated; exception when others then null; end $$; do $$ begin create role anon; exception when others then null; end $$; do $$ begin create role service_role; exception when others then null; end $$;
create schema auth; create schema storage;
create table auth.users (id uuid primary key, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true),'')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create table public.tenants (id uuid primary key, name text);
create table public.profiles (id uuid primary key, name text, email text, status text default 'Active', username text, created_at timestamptz default now());
create table public.memberships (tenant_id uuid, user_id uuid, role text);
create function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.ten', true),'')::uuid $$;
create function public.auth_role() returns text language sql stable as $$ select role from public.memberships where user_id = auth.uid() and tenant_id = public.auth_tenant_id() $$;
create function public.is_admin() returns boolean language sql stable as $$ select coalesce(public.auth_role() = 'admin',false) $$;
create function public.is_rks_tenant(p uuid) returns boolean language sql stable as $$ select exists(select 1 from public.tenants where id=p and name like 'RKS%') $$;
create function public.ff_rules_tenant(p uuid) returns boolean language sql stable as $$ select public.is_rks_tenant(p) $$;
create function public.kyc_tenant() returns uuid language sql stable as $$ select public.auth_tenant_id() $$;
create table public.access_catalogue (key text primary key, company text, page text, label text, kind text, requires text, sort int);
create table public.access_items (key text, company_id uuid, parent_key text, label text, page text, kind text, admin_only boolean, money boolean, needs text, sort int, unique(company_id,key));
create table public.access_grants (tenant_id uuid, user_id uuid, key text, granted_by text);
create function public.can(p_key text) returns boolean language sql stable as $$ select public.is_admin() or (exists(select 1 from public.access_grants g where g.tenant_id=public.auth_tenant_id() and g.user_id=auth.uid() and g.key=p_key) and exists (select 1 from public.access_catalogue where key=p_key)) $$;
create table public.employees (id text primary key, tenant_id uuid not null default public.auth_tenant_id(), code text, name text, email text, status text, data jsonb not null default '{}', updated_at timestamptz default now());
alter table public.employees enable row level security;
create policy "read employees" on public.employees for select to authenticated using (tenant_id = public.auth_tenant_id() and public.is_admin());
create policy "rks_employees_read" on public.employees as restrictive for select using ((not public.ff_rules_tenant(tenant_id)) or (select (public.is_admin() or public.can('hr.employees.view'))));
grant select, insert, update, delete on public.employees to authenticated;
create table public.employee_kyc (tenant_id uuid, user_id uuid, status text);
create table public.employee_kyc_files (tenant_id uuid, user_id uuid);
create table public.employee_kyc_change_requests (tenant_id uuid, user_id uuid);
alter table public.employee_kyc enable row level security; alter table public.employee_kyc_files enable row level security; alter table public.employee_kyc_change_requests enable row level security;
grant select on public.employee_kyc, public.employee_kyc_files, public.employee_kyc_change_requests to authenticated;
create table public.invoice_receipts (id uuid primary key, voided_at timestamptz);
-- bank (2010 subset)
create table public.zoho_bank_txns (tenant_id uuid, txn_id text, direction text, date date, amount numeric, currency text, payee text default '', description text default '', reference text default '', removed_at timestamptz, primary key (tenant_id, txn_id));
create table public.bank_txn_links (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), txn_id text not null,
  direction text not null check (direction in ('in', 'out')), kind text not null check (kind in ('receipt', 'booking', 'bill')),
  amount numeric not null check (amount > 0), booking_id uuid, invoice_id uuid, receipt_id uuid, bill_source text check (bill_source in ('erp', 'zoho')),
  bill_ref text, doc_no text, party text, note text, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  removed_at timestamptz, removed_by_name text, remove_reason text,
  foreign key (tenant_id, txn_id) references public.zoho_bank_txns(tenant_id, txn_id),
  check (kind <> 'receipt' or (direction = 'in' and invoice_id is not null)),
  check (kind <> 'bill' or (direction = 'out' and bill_source is not null and bill_ref is not null)),
  check (kind <> 'booking' or booking_id is not null));
create or replace function public.bank_match_can() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid() is not null and public.auth_role() not in ('customer', 'agent')
                  and (public.is_admin() or public.can('fin.bank.view')), false)
$$;
create or replace function public._bank_txn_left(p_tenant uuid, p_txn text) returns numeric
language sql stable security definer set search_path = public as $$
  select round(t.amount - coalesce((select sum(l.amount) from public.bank_txn_links l
                                     where l.tenant_id = t.tenant_id and l.txn_id = t.txn_id and l.removed_at is null), 0), 2)
    from public.zoho_bank_txns t where t.tenant_id = p_tenant and t.txn_id = p_txn
$$;
create or replace function public._bank_name_key(p text) returns text
language sql immutable set search_path = public as $$
  select x.w from regexp_split_to_table(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z ]', ' ', 'g')), '\s+') with ordinality as x(w, n)
   where length(x.w) >= 4 and x.w not in ('THE', 'SHRI', 'MESSRS', 'INDIA', 'INDIAN', 'PRIVATE', 'LIMITED', 'COMPANY', 'CORPORATION', 'INTERNATIONAL',
         'GLOBAL', 'LOGISTICS', 'SHIPPING', 'TRADING', 'TRADERS', 'ENTERPRISES', 'EXPORTS', 'IMPORTS', 'EXPORT', 'IMPORT', 'INDUSTRIES', 'AGENCY',
         'AGENCIES', 'SERVICES', 'SOLUTIONS', 'GROUP', 'FREIGHT', 'CARGO', 'LINES', 'NEFT', 'RTGS', 'IMPS', 'TRANSFER')
   order by x.n limit 1
$$;
create or replace function public._bank_take(p_txn text, p_amount numeric) returns public.zoho_bank_txns
language plpgsql security definer set search_path = public as $$
declare t public.zoho_bank_txns; v_free numeric;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  select * into t from public.zoho_bank_txns where tenant_id = public.auth_tenant_id() and txn_id = p_txn and removed_at is null for update;
  if not found then raise exception 'That bank line is not in the feed (or Zoho removed it).' using errcode = 'no_data_found'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter an amount above zero.' using errcode = 'restrict_violation'; end if;
  v_free := public._bank_txn_left(t.tenant_id, t.txn_id);
  if p_amount > v_free + 0.005 then
    raise exception 'Only % of this bank line is left to match.', to_char(greatest(v_free, 0), 'FM99999999990.00') using errcode = 'restrict_violation';
  end if;
  return t;
end $$;
create or replace function public.bank_unlink(p_link uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.bank_txn_links; v_me text;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select * into k from public.bank_txn_links where id = p_link and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That match does not exist or is already removed.' using errcode = 'no_data_found'; end if;
  if k.receipt_id is not null and exists (select 1 from public.invoice_receipts r where r.id = k.receipt_id and r.voided_at is null) then
    perform public.void_receipt(k.receipt_id, left('Bank match removed: ' || trim(p_reason), 200));
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.bank_txn_links set removed_at = now(), removed_by_name = coalesce(v_me, 'Finance'), remove_reason = left(trim(p_reason), 200)
   where id = k.id and removed_at is null;
  return jsonb_build_object('left', public._bank_txn_left(k.tenant_id, k.txn_id));
end $$;
\i supabase/migrations/1103_rks_people_and_salary.sql
\i supabase/migrations/2050_rks_hr.sql
-- ── data ──
insert into tenants values ('11111111-1111-1111-1111-111111111111','RKS Global Logistics'),('22222222-2222-2222-2222-222222222222','Kinetic Line');
insert into profiles(id,name,email) values ('aaaaaaaa-0000-0000-0000-000000000001','Admin','a@x'),('0137b53c-1264-43df-82ca-938a564fc977','Chitra Lad','c@x'),('be7d3715-3883-4584-82d2-323e96d64cc8','Bank staff','s@x');
insert into memberships values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','admin'),('11111111-1111-1111-1111-111111111111','0137b53c-1264-43df-82ca-938a564fc977','staff'),('22222222-2222-2222-2222-222222222222','0137b53c-1264-43df-82ca-938a564fc977','staff'),('11111111-1111-1111-1111-111111111111','be7d3715-3883-4584-82d2-323e96d64cc8','staff');
insert into access_catalogue values ('fin.bank.view','rks','Finance','bank','view',null,1);
insert into access_grants values ('11111111-1111-1111-1111-111111111111','be7d3715-3883-4584-82d2-323e96d64cc8','fin.bank.view','x');
-- 2050's grant ran before the memberships existed here: run it again
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id, '0137b53c-1264-43df-82ca-938a564fc977'::uuid, k.key, '2050' from public.tenants t cross join (values ('hr.rks.view'), ('hr.rks.use')) k(key)
 where public.is_rks_tenant(t.id) and exists (select 1 from public.memberships m where m.tenant_id = t.id and m.user_id = '0137b53c-1264-43df-82ca-938a564fc977'::uuid);
insert into employees(id,tenant_id,code,name,status,data) values ('emp-1','11111111-1111-1111-1111-111111111111','EMP-1','Ramesh Kumar','Active','{}'),('emp-k','22222222-2222-2222-2222-222222222222','EMP-9','Kin Person','Active','{}');
insert into rks_people_pay(employee_id,tenant_id,monthly_inr) values ('emp-1','11111111-1111-1111-1111-111111111111',31000);
insert into zoho_bank_txns values ('11111111-1111-1111-1111-111111111111','T1','out','2026-12-01',30000,'INR','RAMESH KUMAR','NEFT SALARY',''),('11111111-1111-1111-1111-111111111111','T2','out','2026-12-02',500,'INR','X','',''),('11111111-1111-1111-1111-111111111111','T3','in','2026-12-02',500,'INR','X','','');
grant usage on schema public, auth, storage to authenticated; grant select on all tables in schema public to authenticated; grant select on auth.users to authenticated;
set role authenticated;
create function pg_temp.as_(u text, t text) returns void language sql as $$ select set_config('t.uid', u, false), set_config('t.ten', t, false) $$;
create function pg_temp.fails(q text) returns boolean language plpgsql as $$ begin execute q; return false; exception when others then return true; end $$;
do $$ begin
  -- HR (Chitra): sees people, marks attendance, runs salary; cannot see bank lines
  perform pg_temp.as_('0137b53c-1264-43df-82ca-938a564fc977', '11111111-1111-1111-1111-111111111111');
  assert public.rks_salary_ok(public.auth_tenant_id()) and not public.bank_match_can(), 'HR rule for Chitra';
  assert (select count(*) from employees) = 1, 'Chitra reads RKS employee records';
  assert (select count(*) from rks_hr_people()) = 3, 'HR people list';
  perform rks_attendance_set('emp-1', array['2026-11-03','2026-11-04']::date[], 'absent');
  perform rks_attendance_set('emp-1', array['2026-11-05']::date[], 'half');
  perform rks_attendance_set('emp-1', array['2026-11-06']::date[], 'present');
  insert into rks_salary_runs(tenant_id, month) values (public.auth_tenant_id(), '2026-11');
  perform rks_salary_refresh((select id from rks_salary_runs where month = '2026-11'));
  assert (select leave_days = 2.5 and absent_days = 2 and half_days = 1 and from_attendance and leave_deduct_inr = 2583.33 and net_inr = 28416.67 from rks_salary_lines), 'salary from attendance';
  assert pg_temp.fails($q$select rks_salary_bank_lines((select id from rks_salary_lines limit 1))$q$), 'HR alone cannot list bank lines';
  -- Chitra at Kinetic: nothing
  perform pg_temp.as_('0137b53c-1264-43df-82ca-938a564fc977', '22222222-2222-2222-2222-222222222222');
  assert not public.rks_salary_ok(public.auth_tenant_id()), 'no HR rule at Kinetic';
  assert pg_temp.fails($q$select rks_attendance_set('emp-k', array['2026-11-03']::date[], 'absent')$q$), 'no attendance at Kinetic';
  -- bank box only: no HR
  perform pg_temp.as_('be7d3715-3883-4584-82d2-323e96d64cc8', '11111111-1111-1111-1111-111111111111');
  assert (select count(*) from employees) = 0 and (select count(*) from rks_attendance) = 0, 'bank staff see no HR';
  assert pg_temp.fails($q$select rks_salary_match_bank((select id from rks_salary_lines limit 1), 'T1', 100)$q$), 'bank staff cannot match salary';
  -- Admin matches
  perform pg_temp.as_('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111');
  assert pg_temp.fails($q$select rks_salary_match_bank((select id from rks_salary_lines limit 1), 'T3', 100)$q$), 'money in cannot pay salary';
  perform rks_salary_match_bank((select id from rks_salary_lines limit 1), 'T2', 500);
  assert (select paid_at is null from rks_salary_lines), 'part match leaves it unpaid';
  perform rks_salary_match_bank((select id from rks_salary_lines limit 1), 'T1', 27916.67);
  assert (select paid_at is not null and paid_via = 'bank' from rks_salary_lines), 'covered -> paid via bank';
  assert pg_temp.fails($q$select rks_salary_match_bank((select id from rks_salary_lines limit 1), 'T1', 1)$q$), 'no more than the net';
  assert pg_temp.fails($q$select rks_attendance_set('emp-1', array['2026-11-07']::date[], 'absent')$q$), 'paid month is locked';
  assert (select party = 'Salary' and doc_no = 'Salary Nov 2026' from bank_txn_links where amount = 500), 'bank screen shows no name';
  -- bank staff cannot unmatch a salary; Admin can, and paid comes off
  perform pg_temp.as_('be7d3715-3883-4584-82d2-323e96d64cc8', '11111111-1111-1111-1111-111111111111');
  assert pg_temp.fails($q$select bank_unlink((select id from bank_txn_links where amount = 500), 'x')$q$), 'bank staff cannot unmatch salary';
  perform pg_temp.as_('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111');
  perform bank_unlink((select id from bank_txn_links where amount = 500), 'test');
  assert (select paid_at is null and paid_via is null from rks_salary_lines), 'unmatch takes paid off';
  -- HR sees the match without the bank line's payee
  perform pg_temp.as_('0137b53c-1264-43df-82ca-938a564fc977', '11111111-1111-1111-1111-111111111111');
  assert (select bool_and(x ->> 'payee' is null) from jsonb_array_elements(rks_salary_bank_links((select id from rks_salary_runs limit 1))) x), 'HR sees no payee';
  raise notice 'hr-db ok';
end $$;
