-- Undo 3903: the tax invoice number is typed on the draft again, as before. Invoices keep the numbers they have.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.cfs_issue_invoice(uuid, text, date);
drop function if exists public.cfs_print_bank();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3903 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.cfs_issue_invoice(uuid) from public, anon; grant execute on function public.cfs_issue_invoice(uuid) to authenticated;
delete from public._functions_before where migration = 3903;
notify pgrst, 'reload schema';
