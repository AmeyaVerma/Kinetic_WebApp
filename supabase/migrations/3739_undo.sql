-- Undo 3739: the report's bookings without their stage; the screens then work it out from the dates again. Run before the undo of 3738.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3739 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3739;
notify pgrst, 'reload schema';
