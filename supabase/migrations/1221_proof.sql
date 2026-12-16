-- 1221 proof: read-only checks after applying 1221_mnr_list.sql. Every row should say true.
select 'function exists, open to logins, closed to anon' as check,
  to_regprocedure('public.rks_mnr_boxes()') is not null
  and has_function_privilege('authenticated', 'public.rks_mnr_boxes()', 'execute')
  and not has_function_privilege('anon', 'public.rks_mnr_boxes()', 'execute') as ok
union all select 'no amount column returned',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) !~* '(expected|amount|currency|rate|sell|buy|profit)';
