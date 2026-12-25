-- Every row should say ok.
select 'check_1 Sudarshan can link on RKS' as check, case when public.access_new('1aca8f16-a17c-4a99-96a9-a67302d0a430','be7d3715-3883-4584-82d2-323e96d64cc8','staff','acc.zoho.use') then 'ok' else 'FAIL' end as result
union all
select 'check_2 no other RKS staff has the tick', case when count(*) = 0 then 'ok' else 'FAIL' end
  from public.access_grants g join public.memberships m on m.user_id = g.user_id and m.tenant_id = g.tenant_id
 where g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and g.key = 'acc.zoho.use' and m.role <> 'admin' and g.user_id <> 'be7d3715-3883-4584-82d2-323e96d64cc8'

