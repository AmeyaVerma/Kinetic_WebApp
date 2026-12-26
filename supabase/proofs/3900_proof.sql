-- 3900 to 3905 proof: read only, run after the six files on live. Every row must say true. Last line: nothing that was there has changed its money.
select 'gate-out settings' what, count(*) = 3 ok from public.cfs_config where key in ('out_payment_check', 'out_credit_customers', 'out_backdate_days')
union all select 'first numbers', count(*) = 6 from public.cfs_config where key ~ '^(inv|pi|noc)_pattern_(mswc|drt)$'
union all select 'depot columns', count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_containers' and column_name in ('empty_depot', 'empty_ref')
union all select 'NOC can be cancelled', count(*) = 3 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_noc' and column_name in ('cancelled_at', 'cancelled_by_name', 'cancel_reason')
union all select 'new tables have row rules', count(*) = 4 from pg_tables where schemaname = 'public' and tablename in ('cfs_bill_files', 'cfs_party_branches', 'cfs_party_contacts', 'cfs_party_docs') and rowsecurity
union all select 'nobody outside reads them', not exists (select 1 from unnest(array['cfs_bill_files', 'cfs_party_branches', 'cfs_party_contacts', 'cfs_party_docs']) x where has_table_privilege('anon', 'public.' || x, 'select'))
union all select 'functions present', count(*) = 4 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_cfs_out_missing', 'cfs_out_check', 'cfs_bank_free', 'cfs_bank_feed_info')
union all select 'the inner check is not open to a login', not has_function_privilege('authenticated', 'public._cfs_out_missing(public.cfs_containers, date)', 'execute')
union all select 'terminal on the vessel and voyage', count(*) = 1 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_voyages' and column_name = 'terminal'
union all select 'payment first', bool_and(value = 'off') from public.cfs_config where key = 'out_credit_customers'
union all select 'Zoho may bring the bank lines of Fedrex', exists (select 1 from public.zoho_bank_feed_config c, public.tenants t where c.key = 'tenants' and public.is_fedrex_tenant(t.id) and position(t.id::text in c.value) > 0)
union all select 'TDS letter columns', count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_receipts' and column_name in ('tds_letter_path', 'tds_letter_at')
union all select 'the tax number is given at issue', count(*) = 1 and bool_and(pg_get_function_arguments(oid) like '%p_no text%') and not bool_or(has_function_privilege('anon', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'cfs_issue_invoice'
union all select 'an invoice can be billed to a branch', pg_get_functiondef('public.cfs_save_invoice(jsonb,jsonb,jsonb)'::regprocedure) like '%branch_id%'
union all select 'paid figures still equal the receipts', not exists (select 1 from public.cfs_invoices i where exists (select 1 from public.cfs_receipts r where r.invoice_id = i.id)
   and abs(i.paid_amount - (select coalesce(sum(amount + tds_amount), 0) from public.cfs_receipts r where r.invoice_id = i.id and r.voided_at is null)) > 0.01);
