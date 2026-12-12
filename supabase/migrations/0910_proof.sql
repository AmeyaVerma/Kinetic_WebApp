-- Rolled-back proof for 0910: the viewer list exists, holds the three seeded people (by name), and nobody else; nothing is kept.
begin;
\i 0910_access_overview_viewers.sql
-- 1. who was seeded (expect Siddharth, Seema and Rohit, RKS only)
select t.name as company, p.name as person, v.added_by
  from public.access_overview_viewers v join public.profiles p on p.id = v.user_id join public.tenants t on t.id = v.tenant_id
 order by t.name, p.name;
-- 2. no Kinetic or Fedrex rows (expect 0)
select count(*) as non_rks_rows from public.access_overview_viewers v where not public.is_rks_tenant(v.tenant_id);
-- 3. the function answers for a seeded person and refuses for a staff member (expect true, then false)
do $$
declare v uuid; s uuid; a boolean; b boolean;
begin
  select user_id into v from public.access_overview_viewers limit 1;
  select m.user_id into s from public.memberships m where public.is_rks_tenant(m.tenant_id) and m.role = 'staff'
     and not exists (select 1 from public.access_overview_viewers x where x.user_id = m.user_id) limit 1;
  if v is not null then perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true); a := public.can_see_access_overview(); end if;
  if s is not null then perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true); b := public.can_see_access_overview(); end if;
  raise notice 'seeded viewer sees overview: %, staff sees overview: %', a, b;
end $$;
rollback;
