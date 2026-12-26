-- Undo 3672: a note on a Kinetic NVOCC booking asks for an approval before it is issued again. Notes already issued stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3672 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3672;
notify pgrst, 'reload schema';
