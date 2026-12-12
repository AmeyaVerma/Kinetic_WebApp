-- Rolled-back proof for 0911: before, the RKS users with no employee row; after, none are missing and nothing else changed.
begin;
create temp table p0911 (phase text, rks_users int, missing int, rks_employees int, other_employees int) on commit drop;
create or replace function pg_temp.snap(ph text) returns void language sql as $$
  insert into p0911
  select ph,
         (select count(*) from public.memberships m where public.is_rks_tenant(m.tenant_id) and m.role not in ('customer','agent')),
         (select count(*) from public.memberships m join public.profiles p on p.id = m.user_id
           where public.is_rks_tenant(m.tenant_id) and m.role not in ('customer','agent') and p.email is not null
             and not exists (select 1 from public.employees e where e.tenant_id = m.tenant_id and lower(trim(e.email)) = lower(trim(p.email)))),
         (select count(*) from public.employees e where public.is_rks_tenant(e.tenant_id)),
         (select count(*) from public.employees e where not public.is_rks_tenant(e.tenant_id));
$$;
select pg_temp.snap('before');
\i 0911_rks_employee_rows_for_users.sql
select pg_temp.snap('after');
-- expect: missing goes to 0 after; rks_employees grows by the before-missing count; other_employees unchanged
select * from p0911 order by phase desc;
-- the new rows (expect one per missing user, codes continuing EMP-nnnn)
select code, name, email, data->>'platformRole' as role from public.employees where data->>'createdBy' = 'SQL 0911 (Siddharth 34)' order by code;
-- running it again changes nothing (expect 0 rows inserted)
\i 0911_rks_employee_rows_for_users.sql
select pg_temp.snap('again');
select * from p0911 where phase = 'again';
rollback;
