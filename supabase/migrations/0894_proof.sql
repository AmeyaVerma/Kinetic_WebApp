-- Rolled-back proof for 0894. Run from supabase/migrations with psql. Nothing is kept.
begin;
\i 0894_customer_lane_rates.sql
select 'table present' as check, to_regclass('public.customer_lane_rates') is not null as ok;
select 'RLS on' as check, relrowsecurity as ok from pg_class where oid = 'public.customer_lane_rates'::regclass;
select 'anon has nothing' as check, not has_table_privilege('anon', 'public.customer_lane_rates', 'select') as ok;
-- a non-admin member of an RKS company sees no rows even when one exists
do $$
declare a uuid; s uuid; t uuid; p uuid; n int;
begin
  select m.tenant_id, m.user_id into t, a from public.memberships m where m.role = 'admin' and public.is_rks_tenant(m.tenant_id) limit 1;
  select m.user_id into s from public.memberships m where m.tenant_id = t and m.role <> 'admin' limit 1;
  select id into p from public.parties where tenant_id = t limit 1;
  if a is null or s is null or p is null then raise notice 'no RKS admin/staff/party; skipped'; return; end if;
  insert into public.customer_lane_rates (tenant_id, party_id, origin, destination, container_type, rate) values (t, p, 'NHAVA SHEVA', 'JEBEL ALI', '40''HC', 900);
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.customer_lane_rates;
  reset role;
  raise notice 'staff sees % lane rates', n;
  if n <> 0 then raise exception 'PROOF FAILED: staff can read lane rates'; end if;
end $$;
rollback;
