-- Every row should say ok.
select 'check_1 step on Sea FCL and Sea LCL exports at 607' as check, case when count(*) = 2 and bool_and(seq = 607 and not optional and active) then 'ok' else 'FAIL' end as result
  from public.lifecycle_steps where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and code = 'exp_cust_bl_released'
union all
select 'check_2 function exists', case when count(*) = 1 then 'ok' else 'FAIL' end from pg_proc where proname = 'rks_export_bl_release'
union all
select 'check_3 no other tenant got the step', case when count(*) = 0 then 'ok' else 'FAIL' end
  from public.lifecycle_steps where code = 'exp_cust_bl_released' and tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430';
