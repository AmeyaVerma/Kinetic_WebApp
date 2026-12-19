-- 1590 proof (read only): every line should say true.
select 'import step on RKS Sea FCL' as check, exists (select 1 from public.lifecycle_steps where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and direction = 'Import' and mode = 'Sea FCL' and code = 'imp_obl_received' and optional and active and seq = 75) as ok
union all select 'import step on RKS Sea LCL', exists (select 1 from public.lifecycle_steps where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and direction = 'Import' and mode = 'Sea LCL' and code = 'imp_obl_received' and optional and active)
union all select 'step only once per mode', (select count(*) from public.lifecycle_steps where code = 'imp_obl_received') = 2
union all select 'no other company got the step', not exists (select 1 from public.lifecycle_steps where code = 'imp_obl_received' and tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430')
union all select 'seq 75 is free otherwise on RKS imports', (select count(*) from public.lifecycle_steps where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and direction = 'Import' and mode = 'Sea FCL' and seq = 75 and active) = 1
union all select 'list function', to_regprocedure('public.rks_bl_pending()') is not null
union all select 'set type function', to_regprocedure('public.rks_bl_pending_set_type(uuid,text)') is not null
union all select 'mark function', to_regprocedure('public.rks_bl_pending_mark(uuid,text,date,text)') is not null
union all select 'list is security definer', (select prosecdef from pg_proc where oid = 'public.rks_bl_pending()'::regprocedure)
union all select 'list reads only the caller company', position('auth_tenant_id()' in pg_get_functiondef('public.rks_bl_pending()'::regprocedure)) > 0
union all select 'mark ticks through tick_ff_step', position('tick_ff_step' in pg_get_functiondef('public.rks_bl_pending_mark(uuid,text,date,text)'::regprocedure)) > 0
union all select 'set type needs rb.lifecycle.use', position('rb.lifecycle.use' in pg_get_functiondef('public.rks_bl_pending_set_type(uuid,text)'::regprocedure)) > 0
union all select 'anon cannot run the list', not has_function_privilege('anon', 'public.rks_bl_pending()', 'execute')
union all select 'anon cannot mark', not has_function_privilege('anon', 'public.rks_bl_pending_mark(uuid,text,date,text)', 'execute')
union all select 'signed-in users can run the list', has_function_privilege('authenticated', 'public.rks_bl_pending()', 'execute')
union all select 'no RKS import step count changed (step is optional)', not exists (select 1 from public.lifecycle_steps where code = 'imp_obl_received' and not optional)
union all select 'labels', public.rks_bl_type_label('Original') = 'OBL' and public.rks_bl_type_label('Telex') = 'Telex' and public.rks_bl_type_label('SWB') = 'Seaway' and public.rks_bl_type_label(null) = 'Not set';
