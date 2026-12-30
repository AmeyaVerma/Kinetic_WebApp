-- Undo 4039: the saves work as before (a save repeated after a dropped line can make a second record again). No booking or invoice is touched; only the list of form keys goes.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4039 and signature = '(done)') then raise exception '4039 is not there. Nothing was changed.'; end if; end $u$;
drop function public.save_invoice_once(jsonb, uuid), public.rks_new_booking_once(jsonb, jsonb, uuid);
drop table public.form_saves;
delete from public._functions_before where migration = 4039;
notify pgrst, 'reload schema';
