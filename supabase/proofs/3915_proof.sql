-- Read only. Every row must say true.
with f as (select oid::regprocedure::text n, prosrc s from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'cfs')
select 'one UTR once per invoice, not before the job' what, s like '%already recorded on this invoice%' and s like '%before the job order and the proforma%' ok from f where n = 'cfs_receipt_before()'
union all select 'one UTR once per bill', s like '%already recorded on this bill%' from f where n = 'cfs_bill_payment_before()'
union all select 'one UTR once as an advance', s like '%is already saved as%' and s like '%more than a year back%' from f where n = 'cfs_advance_before()'
union all select 'box: twice, below zero, RMS taken off', s like '%on this job order already%' and s like '%cannot be below zero%' and s like '%without it the box waits for customs%' from f where n = 'cfs_container_before()'
union all select 'a voyage change is in every history', (select s like '%_cfs_voyage_words%' from f where n = 'cfs_master_to_jobs()') and (select s like '%cfs.voyage_by%' from f where n = 'cfs_jo_to_voyage()')
union all select 'note number and date have limits', s like '%at most 16 characters%' and s like '%before the invoice (%' and s like '%before the bill (%' from f where n like 'cfs_save_note(%'
union all select 'two new checks are on', count(*) = 2 from pg_trigger where tgname in ('cfs_lot_guard', 'cfs_jo_papers_check') and tgenabled = 'O'
union all select 'only signed-in people call the two remove functions', has_function_privilege('authenticated', 'public.cfs_lot_remove(uuid)', 'execute') and has_function_privilege('authenticated', 'public.cfs_box_remove(uuid,text)', 'execute') and not has_function_privilege('anon', 'public.cfs_box_remove(uuid,text)', 'execute') and not has_function_privilege('anon', 'public.cfs_lot_remove(uuid)', 'execute')
union all select 'nobody calls the helpers from outside', not (has_function_privilege('authenticated', 'public._cfs_voyage_words(date,date,text,text,date,date,text,text)', 'execute') or has_function_privilege('authenticated', 'public.cfs_lot_guard()', 'execute'));
