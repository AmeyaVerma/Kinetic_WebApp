-- Undo 3760: the functions as they were. Ticks given on the two boxes go with the boxes.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3760 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.portal_receipts();
drop function if exists public.portal_invoices_with_file();
drop function if exists public.portal_paper_company();
drop function if exists public._portal_not_mine(uuid, uuid, uuid);
delete from public.access_grants where key in ('appr.type.soa_reopen.view', 'appr.type.soa_reopen.use', 'appr.type.statement_reopen.view', 'appr.type.statement_reopen.use');
delete from public.access_catalogue where key in ('appr.type.soa_reopen.view', 'appr.type.soa_reopen.use', 'appr.type.statement_reopen.view', 'appr.type.statement_reopen.use');
delete from public._functions_before where migration = 3760;
notify pgrst, 'reload schema';
