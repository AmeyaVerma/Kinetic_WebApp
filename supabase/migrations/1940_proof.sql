-- 1940 proof: run on live in a block that is rolled back, so nothing stays. Applies 1940, checks it, deletes nothing.
-- (The full behaviour, including delete, credit, restore and undo, is tested on a local copy: bash tests/invoice/delete-db.sh, 40 checks.)
begin;
\i supabase/migrations/1940_rks_admin_delete_invoice.sql
create temp table proof(n int, what text, ok boolean, detail text);
insert into proof select 1, 'functions and triggers are there', count(*) = 5, string_agg(proname, ', ')
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('rks_admin_delete_invoice', 'rks_invoice_delete_preview', 'guard_rks_deleted_invoice', 'guard_rks_receipt_deleted_invoice', 'tg_rks_invoice_restored');
insert into proof select 2, 'triggers on invoices and receipts', count(*) = 3, string_agg(tgname, ', ')
  from pg_trigger where tgname in ('zz_guard_rks_deleted_invoice', 'zz_rks_invoice_restored', 'ab_guard_rks_receipt_deleted_invoice');
insert into proof select 3, 'five lists drop deleted RKS invoices', bool_and(pg_get_functiondef(f) like '%deleted_at is null or not public.is_rks_tenant%'), count(*)::text
  from unnest(array['public.account_statement(uuid)', 'public.credit_position(uuid,uuid)', 'public.customer_credit(uuid)', 'public.unpaid_release_invoices(uuid,uuid)', 'public.zoho_payment_suggestions_all()']::regprocedure[]) f;
insert into proof select 4, 'staff cannot call the helpers', not has_function_privilege('authenticated', 'public._rks_invoice_delete_blocker(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.rks_admin_delete_invoice(uuid,text,text)', 'execute'), null;
insert into proof select 5, 'RKS2627058 can be deleted (not in Zoho, no note, open period)', public._rks_invoice_delete_blocker(i.id) is null, coalesce(public._rks_invoice_delete_blocker(i.id), 'ok')
  from public.invoices i where i.id = 'c37166b1-0a1f-4f4a-8a78-d342e4843b74';
insert into proof select 6, 'an RKS invoice in Zoho is refused', coalesce(bool_and(public._rks_invoice_delete_blocker(i.id) like 'This invoice is in Zoho%'), true), count(*)::text
  from (select id from public.invoices where public.is_rks_tenant(tenant_id) and zoho_invoice_id is not null and deleted_at is null limit 20) i;
insert into proof select 7, 'nothing was deleted', not exists (select 1 from public.invoice_delete_log), null;
select * from proof order by n;
rollback;
