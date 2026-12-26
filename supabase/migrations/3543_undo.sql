-- undo 3543: the functions and the door to the tables; the saved invoices stay in their tables (nothing is deleted)
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists kl_port_invoice_doc on public.sales_purchase_docs;
drop function if exists public.tg_port_invoice_doc();
drop function if exists public.kl_port_invoice_list(uuid, uuid);
drop function if exists public.kl_port_invoice_remove(uuid, text);
drop function if exists public.kl_port_invoice_file(uuid, text, text);
drop function if exists public.kl_port_invoice_save(jsonb);
drop function if exists public._kl_port_doc(uuid, text, text);
drop function if exists public.kl_port_invoice_check(text, text, jsonb, uuid);
drop function if exists public.kl_port_match(text[], date);
drop function if exists public._kl_port_may(boolean);
drop policy if exists "port invoices money roles read" on public.kl_port_invoices;
drop policy if exists "port invoices money roles read" on public.kl_port_invoice_lines;
revoke all on public.kl_port_invoices, public.kl_port_invoice_lines from authenticated;
drop trigger if exists kl_port_invoices_audit on public.kl_port_invoices;
drop trigger if exists kl_port_invoice_lines_audit on public.kl_port_invoice_lines;
delete from public._functions_before where migration = 3543 and signature = '(done)';
