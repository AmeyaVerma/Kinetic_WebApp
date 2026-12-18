-- 1370 proof. 1: the pieces exist. 2: the MBL consignee rule is on at RKS. 3: every sync, with its before and after.
select to_regclass('public.bl_sync_log') log_table,
       to_regprocedure('public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb)') apply_fn,
       to_regprocedure('public.save_bl_check_quiet(uuid, jsonb, text)') quiet_fn,
       position('app.bl_quiet' in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0 quiet_aware;
select label, active from public.bl_check_rules where kind = 'party_contains' and applies_to = 'MBL' and public.is_rks_tenant(tenant_id);
select booking_ref, source, created_at, before, after, refused, jsonb_array_length(coalesce(containers_after, '[]')) boxes_after from public.bl_sync_log order by created_at desc;
