-- Read only, after 3921 (and after 3921_links.sql for the last row). Every row must say true.
select 'a customer tariff cannot be saved without a customer' what, exists (select 1 from pg_trigger where tgrelid = 'public.cfs_tariffs'::regclass and tgname = 'cfs_tariffs_needs_customer' and tgenabled = 'O')
union all select 'only signed-in people link a tariff', has_function_privilege('authenticated', 'public.cfs_link_tariff(uuid,uuid)', 'execute') and not has_function_privilege('anon', 'public.cfs_link_tariff(uuid,uuid)', 'execute')
union all select 'the storage tables keep no customer', not exists (select 1 from public.cfs_tariffs where standard_for is not null and customer_id is not null)
union all select 'no customer has two running tariffs for one CFS', not exists (select 1 from public.cfs_tariffs where customer_id is not null and status = 'active' and source is distinct from 'Not saved' group by tenant_id, customer_id, partner_code having count(*) > 1)
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)')
union all select 'every customer tariff in use has a customer (after 3921_links.sql)', not exists (select 1 from public.cfs_tariffs where standard_for is null and customer_id is null and status = 'active' and source is distinct from 'Not saved');
