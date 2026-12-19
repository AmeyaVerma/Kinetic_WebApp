-- Proof for 2130 (read only, run after applying). Each line should say ok.
select case when count(*) = 2 then 'ok' else 'FAIL' end || ': hold step on RKS Sea FCL and Sea LCL imports, optional, seq 76' as check_1
  from public.lifecycle_steps
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and code = 'imp_agent_hold' and direction = 'Import'
   and mode in ('Sea FCL', 'Sea LCL') and optional and active and seq = 76 and kind = 'tick';
select case when count(*) = 0 then 'ok' else 'FAIL' end || ': no other company got the step' as check_2
  from public.lifecycle_steps where code = 'imp_agent_hold' and tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid;
select case when to_regprocedure('public.rks_release_hold()') is not null then 'ok' else 'FAIL' end || ': rks_release_hold() exists' as check_3;
select case when not has_function_privilege('anon', 'public.rks_release_hold()', 'execute') then 'ok' else 'FAIL' end || ': anon cannot run it' as check_4;
-- run as postgres the list is empty (no company): it reads only the signed-in person's company
select case when count(*) = 0 then 'ok' else 'FAIL' end || ': no rows without a signed-in company' as check_5 from public.rks_release_hold();
