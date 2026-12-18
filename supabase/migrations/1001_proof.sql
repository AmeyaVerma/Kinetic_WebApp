-- Rolled-back proof for 1001 (run from supabase/migrations with psql). Nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql

select 'new kl ticks (expect 7)' as check, count(*)::text as result from public.access_catalogue where key like 'kl.%'
union all select 'soa key is money (expect true)', public.kl_money_key('soa.page.view')::text
union all select 'fleet key is money (expect false)', public.kl_money_key('kl.fleet.view')::text;

-- A Kinetic staff member with soa.page.view ticked still cannot open it; a fleet tick works.
create temp table who on commit drop as
select m.user_id, m.tenant_id from public.memberships m join public.profiles p on p.id = m.user_id
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role not in ('admin', 'customer', 'agent') and p.active_tenant_id = m.tenant_id
 order by p.name limit 1;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select tenant_id, user_id, k, 'proof 1001' from who, unnest(array['soa.page.view', 'kl.fleet.view']) k on conflict do nothing;
select set_config('request.jwt.claims', json_build_object('sub', user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_staff from who;
select 'staff soa.page.view ticked (expect false)' as check, public.can('soa.page.view')::text as result
union all select 'staff kl.fleet.view ticked (expect true)', public.can('kl.fleet.view')::text
union all select 'staff sees profit (expect false)', public.kl_sees_profit()::text
union all select 'staff sees amounts without tick (expect false)', public.kl_sees_amounts()::text
union all select 'staff SOA agreements visible (expect 0)', (select count(*) from public.soa_agreements)::text
union all select 'staff hire costs visible (expect 0)', (select count(*) from public.container_hire_costs)::text
union all select 'my_access has no soa key (expect 0)', (select count(*) from public.my_access() a where a.key like 'soa.%')::text;

-- RKS unchanged: an RKS staff member's answers are the same before and after (same function body for RKS).
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role not in ('admin', 'customer', 'agent') and p.active_tenant_id = m.tenant_id order by p.name limit 1;
select 'rks staff my_access count (compare with before)' as check, count(*)::text from public.my_access();
rollback;
