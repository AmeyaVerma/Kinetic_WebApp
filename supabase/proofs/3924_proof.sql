-- Read only. Every row must say true.
select 'free and paid days are kept with the invoice' what, count(*) = 2 ok from information_schema.columns where table_schema = 'public' and table_name = 'cfs_invoice_containers' and column_name in ('free_days', 'paid_days')
union all select 'the invoice saves them', prosrc like '%total_days, free_days, paid_days, storage_charges)%' from pg_proc where oid = 'public.cfs_save_invoice(jsonb,jsonb,jsonb)'::regprocedure
union all select 'En-Block: 0 free days by tariff', prosrc like '%''Enbloc'' then return 0;%' from pg_proc where oid = 'public._cfs_free_days(uuid,date,text,text)'::regprocedure
union all select 'En-Block: 0 free days on the container', prosrc like '%''Enbloc'') then new.free_days := 0;%' from pg_proc where oid = 'public.cfs_container_before()'::regprocedure
union all select 'a changed type gives the free days of the new type', count(*) = 1 from pg_trigger where tgrelid = 'public.cfs_job_orders'::regclass and tgname = 'cfs_jo_type_free_days'
union all select 'no En-Block container in the CFS has free days', not exists (select 1 from public.cfs_containers c join public.cfs_job_orders j on j.id = c.job_order_id where j.jo_type = 'Enbloc' and c.cfs_in_date is not null and c.cfs_out_date is null and coalesce(c.free_days, 0) <> 0)
union all select 'nobody calls the new function directly', not has_function_privilege('authenticated', 'public.cfs_jo_type_free_days()', 'execute') and not has_function_privilege('anon', 'public.cfs_jo_type_free_days()', 'execute')
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3924 and signature = '(done)');
