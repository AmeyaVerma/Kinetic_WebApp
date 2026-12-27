-- Read only. Every row must say true.
select 'the table has row rules' what, rowsecurity ok from pg_tables where schemaname = 'public' and tablename = 'cfs_advances'
union all select 'nobody outside reads it', not has_table_privilege('anon', 'public.cfs_advances', 'select')
union all select 'the list is for logins only', has_function_privilege('authenticated', 'public.cfs_advances_left(uuid)', 'execute') and not has_function_privilege('anon', 'public.cfs_advances_left(uuid)', 'execute')
union all select 'the inner sum is for nobody', not has_function_privilege('authenticated', 'public._cfs_advance_left(uuid)', 'execute')
union all select 'the two triggers stand', count(*) = 2 from pg_trigger where tgrelid = 'public.cfs_advances'::regclass and tgname in ('cfs_advance_before', 'cfs_advances_bank')
union all select 'the bank functions count advances', count(*) = 3 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('cfs_bank_link', 'cfs_bank_free', '_cfs_bank_from_zoho') and prosrc like '%cfs_advances%'
union all select 'masters count and move advances', count(*) = 2 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('cfs_master_uses', 'cfs_master_merge') and prosrc like '%cfs_advances%'
union all select 'a payment can come out of an advance', prosrc like '%new.advance_id is not null%' from pg_proc where oid = 'public.cfs_receipt_before()'::regprocedure
union all select 'paid figures still equal the receipts', not exists (select 1 from public.cfs_invoices i where exists (select 1 from public.cfs_receipts r where r.invoice_id = i.id)
   and abs(i.paid_amount - (select coalesce(sum(amount + tds_amount), 0) from public.cfs_receipts r where r.invoice_id = i.id and r.voided_at is null)) > 0.01);
