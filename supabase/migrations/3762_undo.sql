-- Undo 3762: the functions as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop policy if exists "kl nvocc receipt amounts" on public.invoice_receipts;
drop function if exists public._kl_receipt_hidden(uuid);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3762 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3762;
notify pgrst, 'reload schema';
