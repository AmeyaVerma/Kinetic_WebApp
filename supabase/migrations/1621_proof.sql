-- 1621 proof (read only): every line should say true.
select 'bl_checks takes slot SI' as check, pg_get_constraintdef((select oid from pg_constraint where conname = 'bl_checks_slot_check')) like '%SI%' as ok
union all select 'save_bl_check knows the kind (v_kind)', position('v_kind' in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0
union all select 'drafts and SI only at RKS', position($a$in ('HBL_DRAFT', 'MBL_DRAFT', 'SI') and public.is_rks_tenant(f.tenant_id)$a$ in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0
union all select 'checks are saved with the kind, not the draft slot', position('values (f.tenant_id, s.id, f.id, v_kind,' in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0
union all select 'no agent rule on the SI', position($a$v_rule := v_kind <> 'SI'$a$ in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0
union all select 'save_bl_check is still security definer', exists (select 1 from pg_proc where proname = 'save_bl_check' and prosecdef)
union all select 'save_bl_check_quiet still calls it', position('save_bl_check(p_file' in pg_get_functiondef('public.save_bl_check_quiet(uuid, jsonb, text)'::regprocedure)) > 0
union all select 'every existing check is HBL or MBL', not exists (select 1 from public.bl_checks where slot not in ('HBL', 'MBL', 'SI'));
