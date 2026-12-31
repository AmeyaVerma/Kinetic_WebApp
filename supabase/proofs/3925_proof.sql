-- Read only. Every row must say true.
select 'an invoice asks for the BL' what, count(*) = 1 ok from pg_trigger where tgrelid = 'public.cfs_invoices'::regclass and tgname = 'cfs_invoices_needs_bl' and tgenabled = 'O'
union all select 'the last BL cannot be removed', count(*) = 1 from pg_trigger where tgrelid = 'public.cfs_jo_files'::regclass and tgname = 'cfs_jo_files_keep_bl' and tgenabled = 'O'
union all select 'nobody calls the new functions directly', not bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['anon', 'authenticated']) r, unnest(array['public._cfs_has_bl(uuid)', 'public.cfs_invoice_needs_bl()', 'public.cfs_jo_file_keep_bl()']) f
union all select 'every open proforma has its BL', not exists (select 1 from public.cfs_invoices i where i.status = 'draft' and i.deleted_at is null and not public._cfs_has_bl(i.job_order_id))
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3925 and signature = '(done)');
