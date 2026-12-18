-- Rolled-back proof for 0832: per Admin login, membership rows readable per company, before and after. Ends in a forced error = undone.
begin;
create temp table p0832 (phase text, who text, company uuid, n int) on commit drop;
grant all on p0832 to authenticated;
create or replace function pg_temp.snap(ph text) returns void language plpgsql as $$
declare a record;
begin
  for a in select distinct m.user_id, p.name from public.memberships m join public.profiles p on p.id=m.user_id where m.role = 'admin' and p.status='Active' loop
    perform set_config('request.jwt.claims', json_build_object('sub', a.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    insert into p0832 select ph, a.name, m.tenant_id, count(*) from public.memberships m group by m.tenant_id;
    execute 'reset role';
  end loop;
end $$;
select pg_temp.snap('before');
\i 0832_memberships_own_company_admin.sql
select pg_temp.snap('after');
do $$ begin raise exception E'PROOF (rolled back)\n%', (select string_agg(format('%s | %s | %s', who, phase, cs), E'\n' order by who, phase desc) from (select who, phase, string_agg(t.name||'='||n, ', ' order by t.name) cs from p0832 join public.tenants t on t.id=p0832.company group by 1,2) x); end $$;
