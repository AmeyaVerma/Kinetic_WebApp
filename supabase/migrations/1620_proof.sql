-- 1620 proof (read only): every line should say true.
select 'bl_auto_lease exists with RLS on' as check, exists (select 1 from pg_class where relname = 'bl_auto_lease' and relrowsecurity) as ok
union all select 'bl_auto_tries exists with RLS on', exists (select 1 from pg_class where relname = 'bl_auto_tries' and relrowsecurity)
union all select 'no policies, so the tables are reached only through the functions', not exists (select 1 from pg_policies where tablename in ('bl_auto_lease', 'bl_auto_tries'))
union all select 'logged-in users cannot read the tables directly', not has_table_privilege('authenticated', 'public.bl_auto_tries', 'select') and not has_table_privilege('authenticated', 'public.bl_auto_lease', 'select')
union all select 'the four functions are security definer', (select count(*) from pg_proc where proname in ('bl_auto_claim', 'bl_auto_release', 'bl_auto_tried', 'bl_auto_recent_tries') and prosecdef) = 4
union all select 'anon cannot claim the lease', not has_function_privilege('anon', 'public.bl_auto_claim(integer)', 'execute')
union all select 'logged-in users can claim the lease', has_function_privilege('authenticated', 'public.bl_auto_claim(integer)', 'execute')
union all select 'logged-in users can note a try', has_function_privilege('authenticated', 'public.bl_auto_tried(uuid, text, integer, text, text)', 'execute')
-- run as the SQL editor (no login): nothing is claimed or listed
union all select 'no login claims nothing', public.bl_auto_claim(60) = false
union all select 'no login lists no tries', (select count(*) from public.bl_auto_recent_tries(8, 6)) = 0
union all select 'the RKS check is in _bl_auto_ok', position('is_rks_tenant' in pg_get_functiondef('public._bl_auto_ok()'::regprocedure)) > 0
union all select 'no BL function was changed', exists (select 1 from pg_proc where proname = 'save_bl_check' and prosecdef);
