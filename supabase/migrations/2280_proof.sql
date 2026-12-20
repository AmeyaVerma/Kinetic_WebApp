-- 2280 proof (read only, after 2280 and one or two Zoho sync runs): bills read for their lines, how each line's currency was found,
-- and the run start patch in place.
select 'tables' as check, (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('zoho_bill_reads', 'zoho_bill_lines'))::text as result
union all select 'run start patched', (pg_get_functiondef('public.zoho_books_run_start(uuid, boolean)'::regprocedure) like '%zoho_bill_lines_pending%')::text
union all select 'bills read / waiting', (select count(*) from public.zoho_bill_reads)::text || ' / ' || (select public.zoho_bill_lines_pending(tenant_id)::text from public.zoho_books_state limit 1)
union all select 'PDF states', (select string_agg(pdf || ' ' || n, ', ') from (select pdf, count(*) n from public.zoho_bill_reads group by pdf) x)
union all select 'lines by how/currency', (select string_agg(how || ' ' || coalesce(currency, '-') || ' ' || n, ', ') from (select how, currency, count(*) n from public.zoho_bill_lines group by 1, 2) x);
