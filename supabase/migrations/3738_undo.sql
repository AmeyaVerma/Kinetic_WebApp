-- Undo 3738: the five functions as they were, and the trigger gone. Run before the undo of 3737. Release types that were set stay on the bookings.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_kl_close_ticked on public.ff_lifecycle_ticks;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3738 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.tg_kl_close_ticked();
drop function if exists public._kl_paid_proforma(uuid);
delete from public._functions_before where migration = 3738;
notify pgrst, 'reload schema';
