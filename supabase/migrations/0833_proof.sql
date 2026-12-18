-- Rolled-back proof for 0833: per person, ticks stored and what my_access opens, before and after. Ends in a forced error = undone.
begin;
create temp table p0833 (phase text, who text, ticks int, opens int, vendor_bills boolean) on commit drop;
grant all on p0833 to authenticated;
create or replace function pg_temp.snap(ph text) returns void language plpgsql as $$
declare pr record; o int; vb boolean;
begin
  for pr in select p.id, p.name from public.profiles p where p.name in ('Chitra Lad','Dhananjay','Sudarshan Birwedkar','TEST kinetic_only','TEST documentation') loop
    perform set_config('request.jwt.claims', json_build_object('sub', pr.id, 'role', 'authenticated')::text, true);
    select count(*) into o from public.my_access();
    vb := public.can('rb.vendor_bills.view');
    insert into p0833 values (ph, pr.name, (select count(*) from public.access_grants g where g.user_id = pr.id), o, vb);
  end loop;
  insert into p0833 values (ph, 'RKS roles / role grants', (select count(*) from public.roles r where public.is_rks_tenant(r.company_id)), (select count(*) from public.role_grants g join public.roles r on r.id=g.role_id where public.is_rks_tenant(r.company_id)), null);
  insert into p0833 values (ph, 'Kinetic roles / role grants', (select count(*) from public.roles r join public.tenants t on t.id=r.company_id where t.name='Kinetic Line'), (select count(*) from public.role_grants g join public.roles r on r.id=g.role_id join public.tenants t on t.id=r.company_id where t.name='Kinetic Line'), null);
  insert into p0833 values (ph, 'RKS admin-only items', (select count(*) from public.access_items i where public.is_rks_tenant(i.company_id) and i.admin_only), null, null);
end $$;
select pg_temp.snap('before');
\i 0833_rks_admin_staff_ticks.sql
select pg_temp.snap('after');
do $$ begin raise exception E'PROOF (rolled back)\n%', (select string_agg(format('%s | %s | ticks=%s opens=%s vendor_bills=%s', who, phase, ticks, opens, vendor_bills), E'\n' order by who, phase desc) from p0833); end $$;
