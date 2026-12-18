-- Read-only proof for 0941 (run from supabase/migrations with psql). Everything is rolled back.
-- 1. A real RKS Admin still gets every Finance figure.  2. A real RKS staff member with no Finance box is refused.
-- 3. The same person with only "Home" ticked gets the Home figures and is refused Sales and Booking profit.
begin;
\i 0940_finance_access_catalogue.sql
\i 0941_finance_follows_ticks.sql

-- the wrappers and their cores
select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as staff_may_call
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and (p.proname like 'fin\_%' or p.proname like '\_fin\_core\_%') order by 1;

-- 1. Admin
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' and p.active_tenant_id = m.tenant_id order by p.name limit 1;
select 'admin home' as test, public.fin_owner_figures('rks', (now() at time zone 'Asia/Kolkata')::date) is not null as ok;
select 'admin sales' as test, count(*) as rows from public.fin_sales('rks', date_trunc('year', now())::date, now()::date, 'customer');

-- 2 and 3. A staff member of RKS (role staff, RKS open), no Finance box yet
create temp table who on commit drop as
select m.user_id, m.tenant_id from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role not in ('admin', 'customer', 'agent') and p.status = 'Active' and p.active_tenant_id = m.tenant_id
   and not exists (select 1 from public.access_grants g where g.user_id = m.user_id and g.key like 'fin.%')
 order by p.name limit 1;
select set_config('request.jwt.claims', json_build_object('sub', user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff from who;

do $$
begin
  perform public.fin_owner_figures('rks', current_date);
  raise notice 'FAIL: staff with no Finance box got Home';
exception when insufficient_privilege or raise_exception then raise notice 'OK: staff with no Finance box refused (%).', sqlerrm;
end $$;

-- tick Home for them (rolled back at the end)
insert into public.access_grants (tenant_id, user_id, key, granted_by) select tenant_id, user_id, 'fin.home.view', 'proof 0941' from who;
select 'staff home' as test, public.fin_owner_figures('rks', current_date) is not null as ok;
select 'staff home trend' as test, count(*) as rows from public.fin_profit_by_month('rks', (current_date - 365), current_date);
do $$
begin
  perform * from public.fin_sales('rks', current_date - 30, current_date, 'customer');
  raise notice 'FAIL: Home-only staff got Sales';
exception when insufficient_privilege or raise_exception then raise notice 'OK: Home-only staff refused Sales (%).', sqlerrm;
end $$;
do $$
begin
  perform * from public.fin_booking_profit('rks', current_date - 30, current_date);
  raise notice 'FAIL: Home-only staff got Booking profit';
exception when insufficient_privilege or raise_exception then raise notice 'OK: Home-only staff refused Booking profit (%).', sqlerrm;
end $$;
do $$
begin
  perform public.fin_owner_figures('kinetic', current_date);
  raise notice 'FAIL: RKS staff got Kinetic figures';
exception when insufficient_privilege or raise_exception then raise notice 'OK: RKS staff refused other companies (%).', sqlerrm;
end $$;
rollback;
