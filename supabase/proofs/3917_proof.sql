-- Read only. Every row must say true.
with f as (select oid, oid::regprocedure::text n, prosrc s from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'cfs')
select 'a bill and its sales invoice are on one job order' what, not exists (select 1 from public.cfs_bill_sales s join public.cfs_bills b on b.id = s.bill_id join public.cfs_invoices i on i.id = s.invoice_id where not s.off and b.job_order_id is distinct from i.job_order_id) ok
union all select 'only Fedrex has links', not exists (select 1 from public.cfs_bill_sales s where not public.is_fedrex_tenant(s.tenant_id))
union all select 'a bill on a job order with one sales invoice is linked', not exists (select 1 from public.cfs_bills b where b.status <> 'rejected' and b.job_order_id is not null and not exists (select 1 from public.cfs_bill_sales s where s.bill_id = b.id)
  and (select count(*) from public.cfs_invoices i where i.job_order_id = b.job_order_id and i.deleted_at is null and i.status <> 'cancelled') = 1)
union all select 'the three triggers wait for the whole save', count(*) = 3 and bool_and(tgenabled = 'O' and tgdeferrable and tginitdeferred) from pg_trigger where tgname = 'cfs_bill_sales_sync'
union all select 'closing asks for the purchase bill', s like '%after its purchase bill is entered%' and s like '%purchase bills are approved%' and s like '%none left as a draft%' from f where n = 'cfs_jo_a_close_guard()'
union all select 'nobody reaches the table', not has_table_privilege('authenticated', 'public.cfs_bill_sales', 'select, insert, update, delete') and not has_table_privilege('anon', 'public.cfs_bill_sales', 'select, insert, update, delete')
union all select 'the table is locked by row rules', relrowsecurity from pg_class where oid = 'public.cfs_bill_sales'::regclass
union all select 'only signed-in people call the four', count(*) = 4 and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')) from f where n ~ '^cfs_(bill_links|bill_link_choices|bill_link_set|link_gaps)\('
union all select 'nobody calls the helpers from outside', count(*) = 2 and not bool_or(has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')) from f where n ~ '^(_cfs_bill_sales_auto|cfs_bill_sales_sync)\(';
