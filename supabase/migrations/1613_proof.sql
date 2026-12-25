-- 1613 proof: read-only checks after applying 1613_rks_mnr_repairs.sql. Every row should say true.
select 'ff_container_repairs exists with row level security on' as check,
  (select relrowsecurity from pg_class where oid = to_regclass('public.ff_container_repairs')) as ok
union all select 'one repair record per container (unique container_id)',
  exists (select 1 from pg_constraint where conrelid = to_regclass('public.ff_container_repairs') and contype = 'u')
union all select 'logins can only read the table; anon has nothing',
  has_table_privilege('authenticated', 'public.ff_container_repairs', 'select')
  and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'insert')
  and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'update')
  and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'delete')
  and not has_table_privilege('authenticated', 'public.ff_container_repairs', 'truncate')
  and not has_table_privilege('anon', 'public.ff_container_repairs', 'select')
union all select 'read policy: own company, staff only',
  (select qual ~ 'auth_tenant_id' and qual ~ 'customer' and qual ~ 'agent' from pg_policies where schemaname = 'public' and tablename = 'ff_container_repairs' and policyname = 'read ff_container_repairs')
union all select 'audit trigger on the table',
  exists (select 1 from pg_trigger where tgrelid = to_regclass('public.ff_container_repairs') and tgname = 'ff_container_repairs_audit')
union all select 'set_ff_container_repair: staff only, RKS only, closed bookings refused, security definer',
  (select prosrc ~ 'Only company staff can change repairs' and prosrc ~ 'is_rks_tenant' and prosrc ~ 'A closed booking cannot be changed' and prosecdef
     from pg_proc where oid = to_regprocedure('public.set_ff_container_repair(uuid,uuid,jsonb)'))
union all select 'rks_mnr_repairs: staff only, RKS only',
  (select prosrc ~ 'customer' and prosrc ~ 'is_rks_tenant' and prosecdef from pg_proc where oid = to_regprocedure('public.rks_mnr_repairs(uuid)'))
union all select 'both functions open to logins, closed to anon',
  has_function_privilege('authenticated', 'public.set_ff_container_repair(uuid,uuid,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.set_ff_container_repair(uuid,uuid,jsonb)', 'execute')
  and has_function_privilege('authenticated', 'public.rks_mnr_repairs(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.rks_mnr_repairs(uuid)', 'execute')
union all select 'no sell rate or profit column returned',
  pg_get_function_result(to_regprocedure('public.rks_mnr_repairs(uuid)')) !~* '(sell|profit|rate)'
union all select 'no repair record yet (nothing copied)',
  (select count(*) = 0 from public.ff_container_repairs);
