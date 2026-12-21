-- Proof for 2490 (read only). Every row should say ok.
select 'function exists' as check, case when to_regprocedure('public.kl_box_forecast(integer)') is not null then 'ok' else 'FAIL' end as result
union all
select 'Admin check runs first', case when pg_get_functiondef('public.kl_box_forecast(integer)'::regprocedure) ~ 'perform public\.kl_admin_check\(\)' then 'ok' else 'FAIL' end
union all
select 'anon cannot run it', case when not has_function_privilege('anon', 'public.kl_box_forecast(integer)', 'execute') then 'ok' else 'FAIL' end;
