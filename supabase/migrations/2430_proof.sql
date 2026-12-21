-- Proof for 2430. Every row should say ok.
select 'check_1 eleven card ticks in the catalogue' as check, case when count(*) = 11 then 'ok' else 'FAIL ' || count(*) end as result
  from public.access_catalogue where key like 'home.card.%'
union all
select 'check_2 ticks exist at RKS only, none Admin only', case when count(*) filter (where not public.is_rks_tenant(company_id)) = 0
  and count(*) filter (where admin_only) = 0 and count(*) > 0 then 'ok' else 'FAIL' end
  from public.access_items where key like 'home.card.%'
union all
select 'check_3 Chitra has 10, no Money', case when count(*) = 10 and count(*) filter (where key = 'home.card.money.view') = 0 then 'ok' else 'FAIL ' || count(*) end
  from public.access_grants where user_id = '0137b53c-1264-43df-82ca-938a564fc977' and key like 'home.card.%' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
union all
select 'check_4 Sudarshan has Money, Freight, Zoho', case when array_agg(key order by key) = array['home.card.freight.view','home.card.money.view','home.card.zoho.view'] then 'ok' else 'FAIL' end
  from public.access_grants where user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and key like 'home.card.%' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
union all
select 'check_5 Dhananjay has Containers, Pendency, Week', case when array_agg(key order by key) = array['home.card.containers.view','home.card.pendency.view','home.card.week.view'] then 'ok' else 'FAIL' end
  from public.access_grants where user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and key like 'home.card.%' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
union all
select 'check_6 nobody else holds a card tick', case when count(*) = 0 then 'ok' else 'FAIL ' || count(*) end
  from public.access_grants where key like 'home.card.%'
   and user_id not in ('0137b53c-1264-43df-82ca-938a564fc977', 'be7d3715-3883-4584-82d2-323e96d64cc8', '8b16fab2-7df4-442e-adf7-4275c75bc2cd');
