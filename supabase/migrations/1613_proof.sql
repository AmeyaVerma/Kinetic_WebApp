-- Proof for 1613. Every line should be true.
select 'table exists, RLS on, no policies' as check,
  exists (select 1 from pg_class where oid = 'public.ff_container_repairs'::regclass and relrowsecurity)
  and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ff_container_repairs') as ok
union all select 'no direct table rights for anon or authenticated',
  not has_table_privilege('anon', 'public.ff_container_repairs', 'select') and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'select')
  and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'insert')
union all select 'functions are security definer with search_path',
  (select bool_and(prosecdef and proconfig::text like '%search_path%') from pg_proc where pronamespace = 'public'::regnamespace
     and proname in ('rks_container_repairs', 'save_ff_container_repair', 'delete_ff_container_repair')) and
  (select count(*) = 3 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('rks_container_repairs', 'save_ff_container_repair', 'delete_ff_container_repair'))
union all select 'functions: authenticated yes, anon no',
  has_function_privilege('authenticated', 'public.rks_container_repairs(uuid)', 'execute') and not has_function_privilege('anon', 'public.rks_container_repairs(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.save_ff_container_repair(uuid,uuid,uuid,jsonb)', 'execute') and not has_function_privilege('anon', 'public.save_ff_container_repair(uuid,uuid,uuid,jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.delete_ff_container_repair(uuid)', 'execute') and not has_function_privilege('anon', 'public.delete_ff_container_repair(uuid)', 'execute')
union all select 'cost hidden unless money_visible',
  pg_get_functiondef('public.rks_container_repairs(uuid)'::regprocedure) like '%case when v_money then r.repair_cost end%'
union all select 'staff only (customer and agent refused)',
  pg_get_functiondef('public.save_ff_container_repair(uuid,uuid,uuid,jsonb)'::regprocedure) like '%''customer'', ''agent''%'
  and pg_get_functiondef('public.rks_container_repairs(uuid)'::regprocedure) like '%''customer'', ''agent''%'
union all select 'no repairs yet', (select count(*) = 0 from public.ff_container_repairs);
