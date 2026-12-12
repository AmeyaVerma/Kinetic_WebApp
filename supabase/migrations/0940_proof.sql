-- Read-only proof for 0940 (run from supabase/migrations with psql). Everything is rolled back.
-- Shows the 42 Finance boxes in the access list, that each Use needs its View, and that no one has any of them ticked yet.
begin;
\i 0940_finance_access_catalogue.sql

select count(*) filter (where kind = 'view') as views, count(*) filter (where kind = 'use') as uses,
       count(*) filter (where kind = 'use' and requires <> replace(key, '.use', '.view')) as use_without_its_view
  from public.access_catalogue where page = 'Finance' and key like 'fin.%';

select key, label, kind, requires, sort from public.access_catalogue where key like 'fin.%' order by sort;

-- Every RKS company got the same items in access_items, none Admin-only, all marked money.
select t.name, count(*) as items, count(*) filter (where i.admin_only) as admin_only, count(*) filter (where i.money) as money
  from public.access_items i join public.tenants t on t.id = i.company_id
 where i.key like 'fin.%' group by t.name;

-- Nobody starts with a Finance box ticked.
select count(*) as finance_ticks_given from public.access_grants where key like 'fin.%';
rollback;
