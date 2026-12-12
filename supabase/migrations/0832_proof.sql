-- Rolled-back proof for 0832: for every Admin login, how many membership rows per company they can read, before and after.
begin;
create temp table proof_0832 (phase text, admin uuid, company text, n int) on commit drop;
grant all on proof_0832 to authenticated;
do $$ declare a uuid; begin
  for a in select distinct user_id from public.memberships where role = 'admin' loop
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into proof_0832 select 'before', a, t.name, count(*) from public.memberships m join public.tenants t on t.id = m.tenant_id group by t.name;
    perform set_config('role', 'postgres', true);
  end loop; end $$;
\i 0832_memberships_own_company_admin.sql
do $$ declare a uuid; begin
  for a in select distinct user_id from public.memberships where role = 'admin' loop
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    insert into proof_0832 select 'after', a, t.name, count(*) from public.memberships m join public.tenants t on t.id = m.tenant_id group by t.name;
    perform set_config('role', 'postgres', true);
  end loop; end $$;
select admin, phase, string_agg(company || '=' || n, ', ' order by company) from proof_0832 group by 1, 2 order by 1, 2 desc;
rollback;
