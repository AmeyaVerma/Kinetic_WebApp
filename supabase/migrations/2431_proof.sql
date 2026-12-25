-- Every row should say ok.
select 'check_1 Dhananjay has Containers, Job orders, Pendency, Week' as check, case when array_agg(key order by key) = array['home.card.containers.view','home.card.joborders.view','home.card.pendency.view','home.card.week.view'] then 'ok' else 'FAIL' end as result
  from public.access_grants where user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and key like 'home.card.%' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
union all
select 'check_2 Sudarshan has no Odex or Job orders card', case when count(*) = 0 then 'ok' else 'FAIL' end
  from public.access_grants where user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and key in ('home.card.odex.view','home.card.joborders.view')
union all
select 'check_3 Chitra has Odex and Job orders', case when count(*) = 2 then 'ok' else 'FAIL' end
  from public.access_grants where user_id = '0137b53c-1264-43df-82ca-938a564fc977' and key in ('home.card.odex.view','home.card.joborders.view') and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
