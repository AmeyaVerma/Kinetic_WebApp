-- 1611 proof (read only): every line should say true.
with f as (select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) as cti,
                  pg_get_functiondef('public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text)'::regprocedure) as rr,
                  pg_get_functiondef('public.invoice_tds_block(uuid)'::regprocedure) as itb)
select 'override columns on invoices' as check, (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'invoices' and column_name like 'tax_override_%') = 4 as ok
union all select 'override columns guarded by a trigger', exists (select 1 from pg_trigger where tgname = 'zz_guard_rks_tax_override' and tgrelid = 'public.invoices'::regclass)
union all select 'RKS receipts need UTR and payment advice (trigger)', exists (select 1 from pg_trigger where tgname = 'aa_guard_rks_receipt' and tgrelid = 'public.invoice_receipts'::regclass)
union all select 'TDS declaration marks settled RKS Tax Invoices Paid (trigger)', exists (select 1 from pg_trigger where tgname = 'zz_rks_tds_letter_paid' and tgrelid = 'public.ff_doc_files'::regclass)
union all select 'create_tax_invoice: RKS needs the whole list or the Admin override', position('-- 1611: RKS, the draft needs payment' in (select cti from f)) > 0 and position('inv.tax_override_at is null' in (select cti from f)) > 0
union all select 'create_tax_invoice: 1610 check replaced', position('-- 1610: RKS, the draft must be paid' in (select cti from f)) = 0
union all select 'create_tax_invoice: Kinetic and Fedrex keep the 1520 TDS letter check', position('and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) and not public._rks_tenant(inv.tenant_id) then' in (select cti from f)) > 0
union all select 'create_tax_invoice keeps the papers check (1530)', position('-- 1530: change 10' in (select cti from f)) > 0
union all select 'record_receipt: RKS not Paid while TDS declaration pending', position('-- 1611: on RKS, not Paid while the TDS declaration is pending' in (select rr from f)) > 0
union all select 'record_receipt still requires a reference for bank payments', position('Enter the payment reference' in (select rr from f)) > 0
union all select 'invoice_tds_block lets an Admin-allowed Tax Invoice open', position('-- 1611: an Admin allowed' in (select itb from f)) > 0
union all select 'helpers not callable by logins', not has_function_privilege('authenticated', 'public._rks_pay_missing(uuid)', 'execute') and not has_function_privilege('authenticated', 'public._rks_tenant(uuid)', 'execute')
union all select 'anon cannot run the new reads or the override', not has_function_privilege('anon', 'public.rks_tax_invoice_check(uuid)', 'execute') and not has_function_privilege('anon', 'public.rks_pay_gaps(boolean)', 'execute')
   and not has_function_privilege('anon', 'public.rks_receipts_report(boolean)', 'execute') and not has_function_privilege('anon', 'public.rks_tax_override(uuid, text, boolean)', 'execute')
union all select 'logins can run the new reads and the override (the override checks Admin itself)', has_function_privilege('authenticated', 'public.rks_tax_invoice_check(uuid)', 'execute') and has_function_privilege('authenticated', 'public.rks_pay_gaps(boolean)', 'execute')
   and has_function_privilege('authenticated', 'public.rks_receipts_report(boolean)', 'execute') and has_function_privilege('authenticated', 'public.rks_tax_override(uuid, text, boolean)', 'execute')
union all select 'no login reads no rows', (select count(*) from public.rks_pay_gaps(true)) = 0 and (select count(*) from public.rks_receipts_report(true)) = 0 and public.rks_tax_invoice_check(gen_random_uuid()) is null
union all select 'no override set by this migration', not exists (select 1 from public.invoices where tax_override_at is not null);
