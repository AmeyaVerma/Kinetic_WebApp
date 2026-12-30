-- Read only. Every row must say true.
with f as (select oid::regprocedure::text n, prosrc s from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'cfs')
select 'a saved day changes only with a reason' what, s like '%A reason is needed to correct it%' and s like '%new.date_reason := null%' ok from f where n = 'cfs_box_guard()'
union all select 'free days follow the handling line', (select s like '%new.size, new.delivery_type)%' from f where n = 'cfs_container_before()') and (select count(*) = 2 from f where n like '\_cfs\_free\_days(%')
union all select 'free days per line can be edited', s like '%(l.rate, l.free_days) is distinct from%' from f where n like 'cfs_save_tariff(%'
union all select 'tax invoice date has limits', s like '%before the proforma date%' and s like '%more than a year back%' from f where n like 'cfs_issue_invoice(%'
union all select 'delivery date has limits', s like '%is before CFS IN%' and s like '%more than a year ahead%' from f where n like 'cfs_save_invoice(%'
union all select 'an invoice rounded down can be credited in full', s like '%inv.total - inv.round_off%' from f where n like 'cfs_save_note(%'
union all select 'one vendor bill, however it is written', s like '%_cfs_no_key(b.bill_no)%' from f where n like 'cfs_save_bill(%'
union all select 'bill numbers are read the same', public._cfs_no_key('INV/001') = public._cfs_no_key('inv-1') and public._cfs_no_key('1/11') <> public._cfs_no_key('11/1')
union all select 'cancelling keeps the money', count(*) = 1 from pg_trigger where tgname = 'cfs_invoice_cancelled' and tgenabled = 'O'
union all select 'an older payment without an advice is kept too', s like '%cfs.keep%' from f where n = 'cfs_advance_before()'
union all select 'four default days are India''s', count(*) = 4 from information_schema.columns where table_schema = 'public' and table_name in ('cfs_tariffs', 'cfs_invoices', 'cfs_bills', 'cfs_notes') and data_type = 'date' and column_default like '%Asia/Kolkata%'
union all select 'nobody calls the helpers from outside', not (has_function_privilege('authenticated', 'public._cfs_no_key(text)', 'execute') or has_function_privilege('anon', 'public._cfs_free_days(uuid,date,text,text)', 'execute') or has_function_privilege('authenticated', 'public.cfs_invoice_cancelled()', 'execute'));
