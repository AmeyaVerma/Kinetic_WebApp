-- 2451 checks. Should say ok.
select 'check_1 Kinetic stamps placed for the new form' as check,
       case when bool_and(asset_placement->'signature'->>'x' = '416' and asset_placement->'surrender'->>'y' = '329') then 'ok' else 'FAIL' end as result
  from public.company_settings s where public.kl_tenant(s.tenant_id);
