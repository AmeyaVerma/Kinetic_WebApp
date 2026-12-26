-- Undo 3689: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3689 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
-- the column sailing_date_changes.booking_ids stays (history is never removed); nothing reads it after this undo
delete from public._functions_before where migration = 3689;
-- the reader of the NVOCC bookings on a voyage goes too; the added column sailing_date_changes.booking_ids stays, with what was recorded in it
drop function if exists public._kl_voyage_nv(uuid, uuid);
notify pgrst, 'reload schema';
