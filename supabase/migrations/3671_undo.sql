-- Undo 3671: the step is ticked by people again. Ticks already made stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3671 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3671;
drop trigger if exists zz_kl_payment_step on public.invoices; drop trigger if exists zz_kl_payment_step on public.invoice_receipts; drop trigger if exists zz_kl_payment_step on public.rks_credit_note_yes;
drop function if exists public.tg_kl_payment_step(), public._kl_payment_step_sync(uuid);
notify pgrst, 'reload schema';
