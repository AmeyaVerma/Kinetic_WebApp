-- Undo 3801 (before undoing 3800). The saved PDFs stay in storage; the invoices stop pointing at them.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3801 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3801;
drop policy if exists "portal invoice pdf save" on storage.objects;
select set_config('app.booking_close', '1', false), set_config('app.payment_report', '1', false); -- a closed booking or month does not stop this
update public.invoices set pdf_path = null where pdf_path like '%/portal-invoices/%';
select set_config('app.booking_close', '', false), set_config('app.payment_report', '', false);
drop function if exists public.rks_portal_pdf_keep(uuid, text);
drop function if exists public._portal_pdf_may_save(text);
drop function if exists public.rks_portal_pdf_wanted(uuid[]);
drop function if exists public._portal_pdf_may(uuid);
drop function if exists public._portal_pdf_current(uuid, text);
drop function if exists public._portal_pdf_path(uuid);
drop function if exists public._portal_invoice_unapproved(uuid);
notify pgrst, 'reload schema';
