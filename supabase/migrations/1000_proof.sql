-- Rolled-back proof for 1000 (run from supabase/migrations with psql). Nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql

-- Acting as a Kinetic Admin
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

select 'kinetic rules on (expect true)' as check, public.kl_on()::text as result
union all select 'RKS rules on (expect false)', public.kl_tenant((select id from public.tenants where name ilike 'rks%' limit 1))::text
union all select 'settings rows (expect 12)', (select count(*) from public.kl_settings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd')::text
union all select 'admin sees profit (expect true)', public.kl_sees_profit()::text
union all select 'admin sees amounts (expect true)', public.kl_sees_amounts()::text
union all select 'next KLNVO looks right', (public.kl_next_no('KLNVO') ~ ('^KLNVO' || public.fy_code() || '\d{6}$'))::text
union all select 'next KLMTD looks right', (public.kl_next_no('KLMTD') ~ ('^KLMTD' || public.fy_code() || '\d{6}$'))::text;

do $$ begin
  perform public.kl_next_no('KLXX');
  raise notice 'FAIL: unknown prefix accepted';
exception when others then raise notice 'OK: unknown prefix refused (%)', sqlerrm;
end $$;

-- Re-runnable
\i 1000_kl_settings_gates_numbering.sql
select 'second run settings rows (expect 12)' as check, count(*)::text from public.kl_settings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
rollback;
