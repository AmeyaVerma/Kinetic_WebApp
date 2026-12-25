-- 1610 proof (read only): every line should say true.
select 'rks_invoice_report exists, security definer' as check, exists (select 1 from pg_proc where proname = 'rks_invoice_report' and prosecdef) as ok
union all select 'rks_booking_pay_status exists, security definer', exists (select 1 from pg_proc where proname = 'rks_booking_pay_status' and prosecdef)
union all select 'anon cannot run rks_invoice_report', not has_function_privilege('anon', 'public.rks_invoice_report(boolean)', 'execute')
union all select 'anon cannot run rks_booking_pay_status', not has_function_privilege('anon', 'public.rks_booking_pay_status(uuid[])', 'execute')
union all select 'logged-in users can run rks_invoice_report', has_function_privilege('authenticated', 'public.rks_invoice_report(boolean)', 'execute')
union all select 'logged-in users can run rks_booking_pay_status', has_function_privilege('authenticated', 'public.rks_booking_pay_status(uuid[])', 'execute')
-- run as the SQL editor (no login): both return nothing, since there is no company to read
union all select 'no login reads no invoice rows', (select count(*) from public.rks_invoice_report(true)) = 0
union all select 'no login reads no booking status', (select count(*) from public.rks_booking_pay_status(array(select id from public.ff_shipments limit 5))) = 0
union all select 'no table or column added', not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name = 'pay_status')
union all select 'record_receipt still requires a UTR or cheque number', position('Enter the payment reference' in pg_get_functiondef('public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text)'::regprocedure)) > 0
union all select 'create_tax_invoice refuses an unpaid RKS draft', position('-- 1610: RKS, the draft must be paid' in pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) > 0
union all select 'the paid check is for RKS only', position($q$and exists (select 1 from public.tenants t where t.id = inv.tenant_id and t.name ilike 'rks%')
     and (not exists$q$ in pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) > 0
union all select 'create_tax_invoice keeps the TDS letter and papers checks', position('-- 1520: the customer cut TDS' in pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) > 0
   and position('-- 1530: change 10' in pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure)) > 0;
