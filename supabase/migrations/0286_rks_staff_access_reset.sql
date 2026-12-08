-- 0286 RKS Staff access reset: Staff start with no ticks; an Admin ticks, per person, the pages and functions they may see and use.
-- Keeps a copy of what each person held in access_grants_backup_0286 so it can be put back with one insert (see end of file).
-- Touches only RKS non-Admin staff (Chitra Lad, Dhananjay, Sudarshan Birwedkar). Admins, Kinetic and portal logins are untouched.
-- Apply as ONE transaction through execute_sql.
begin;

create table if not exists public.access_grants_backup_0286 as
select g.* from public.access_grants g
  join public.tenants t on t.id = g.tenant_id and t.name ilike 'rks%'
 where g.user_id in ('0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','be7d3715-3883-4584-82d2-323e96d64cc8');
alter table public.access_grants_backup_0286 enable row level security; -- no policy: nobody reads it through the API

delete from public.access_grants g
 using public.tenants t
 where t.id = g.tenant_id and t.name ilike 'rks%'
   and g.user_id in ('0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','be7d3715-3883-4584-82d2-323e96d64cc8');

commit;

-- To put everything back:
--   insert into public.access_grants select * from public.access_grants_backup_0286 on conflict do nothing;
