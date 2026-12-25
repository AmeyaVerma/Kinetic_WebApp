-- 1430 proof (read only): every line should say true.
select 'kl_step_plans exists' as check, to_regclass('public.kl_step_plans') is not null as ok
union all select 'kl_step_plans has RLS', (select relrowsecurity from pg_class where oid = 'public.kl_step_plans'::regclass)
union all select 'rks_alerts reminds Kinetic NVOCC plans', position('public.kl_step_plans' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0
union all select 'rks_alerts still has the RKS planned-date reminder', position('public.ff_step_dates' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0
union all select 'add_record_comment takes bookings', position('p_table = ''bookings''' in pg_get_functiondef('public.add_record_comment(text,uuid,text,uuid[])'::regprocedure)) > 0
union all select 'add_record_comment still takes ff_shipments', position('p_table = ''ff_shipments''' in pg_get_functiondef('public.add_record_comment(text,uuid,text,uuid[])'::regprocedure)) > 0
union all select 'record_comments check takes bookings', exists (select 1 from pg_constraint where conrelid = 'public.record_comments'::regclass and conname = 'record_comments_table_name_check' and pg_get_constraintdef(oid) like '%bookings%')
union all select 'kl_booking_comments exists', to_regprocedure('public.kl_booking_comments(uuid)') is not null
union all select 'Kinetic tenant gets rks_alerts (ff_rules_tenant)', exists (select 1 from public.tenants t where t.name ilike 'kinetic%' and public.ff_rules_tenant(t.id));
