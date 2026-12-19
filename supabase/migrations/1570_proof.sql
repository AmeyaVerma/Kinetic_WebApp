-- 1570 proof (read only): every line should say true.
select 'ff_rollovers exists' as check, to_regclass('public.ff_rollovers') is not null as ok
union all select 'ff_rollovers has RLS', (select relrowsecurity from pg_class where oid = 'public.ff_rollovers'::regclass)
union all select 'ff_rollovers only a read policy', (select count(*) from pg_policies where tablename = 'ff_rollovers') = 1
  and exists (select 1 from pg_policies where tablename = 'ff_rollovers' and cmd = 'SELECT' and qual like '%auth_tenant_id()%')
union all select 'staff cannot write ff_rollovers directly', not has_table_privilege('authenticated', 'public.ff_rollovers', 'insert')
  and not has_table_privilege('authenticated', 'public.ff_rollovers', 'update') and not has_table_privilege('authenticated', 'public.ff_rollovers', 'delete')
union all select 'anon cannot read ff_rollovers', not has_table_privilege('anon', 'public.ff_rollovers', 'select')
union all select 'reason must fit its group', exists (select 1 from pg_constraint where conrelid = 'public.ff_rollovers'::regclass and conname = 'ff_rollovers_reason_in_group')
union all select 'ff_rollovers audited', exists (select 1 from pg_trigger where tgrelid = 'public.ff_rollovers'::regclass and tgname = 'ff_rollovers_audit')
union all select 'ff_roll_over exists, security definer', exists (select 1 from pg_proc where proname = 'ff_roll_over' and prosecdef)
union all select 'anon cannot run ff_roll_over', not has_function_privilege('anon', 'public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text)', 'execute')
union all select 'logged-in users can run ff_roll_over', has_function_privilege('authenticated', 'public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text)', 'execute')
union all select 'ff_shipments unchanged (no new column)', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ff_shipments' and column_name like '%roll%');
