-- 1292 proof: read-only checks after applying 1292_mnr_bl_numbers_and_container_info.sql. Every row should say true.
select 'function exists, open to logins, closed to anon' as check,
  to_regprocedure('public.rks_mnr_boxes()') is not null
  and has_function_privilege('authenticated', 'public.rks_mnr_boxes()', 'execute')
  and not has_function_privilege('anon', 'public.rks_mnr_boxes()', 'execute') as ok
union all select 'returns HBL, MBL and the container info columns',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) ~ 'hbl_no text, mbl_no text, vessel_name text, voyage_no text, seal_no text, custom_seal_no text, gross_weight_kg numeric, packages text, return_depot text, transporter text'
union all select 'still the 1264 gate (RKS and Kinetic) and the left join on containers',
  (select prosrc ~ 'ff_rules_tenant\(v_ten\)' and prosrc ~* 'left join public\.ff_containers' and prosrc ~ 'ff_steps_raw' from pg_proc where oid = 'public.rks_mnr_boxes()'::regprocedure)
union all select 'security definer with a fixed search path',
  (select prosecdef and proconfig::text like '%search_path%' from pg_proc where oid = 'public.rks_mnr_boxes()'::regprocedure)
union all select 'no amount column returned',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) !~* '(expected|amount|currency|rate|sell|buy|profit)';
