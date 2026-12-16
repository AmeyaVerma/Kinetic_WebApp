-- 1222 proof: read-only checks after applying 1222_alerts_speed.sql. Every row should say true.
select 'rks_alerts reads ff_steps_raw and no ff_steps_for' as check,
  (select prosrc like '%ff_steps_raw%' and prosrc not like '%ff_steps_for%' and prosrc like '%v_inv%' from pg_proc where oid = 'public.rks_alerts()'::regprocedure) as ok
union all select 'rks_mnr_boxes reads ff_steps_raw and no ff_steps_for',
  (select prosrc like '%ff_steps_raw%' and prosrc not like '%ff_steps_for%' from pg_proc where oid = 'public.rks_mnr_boxes()'::regprocedure)
union all select 'still security definer with a fixed search_path',
  (select bool_and(prosecdef and proconfig::text like '%search_path%') from pg_proc where oid in ('public.rks_alerts()'::regprocedure, 'public.rks_mnr_boxes()'::regprocedure))
union all select 'still closed to anon',
  not has_function_privilege('anon', 'public.rks_alerts()', 'execute') and not has_function_privilege('anon', 'public.rks_mnr_boxes()', 'execute');
-- For a look: run as an RKS staff login, rks_alerts() should now take well under 1 s (it took about 5.4 s).
