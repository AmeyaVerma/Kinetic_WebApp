-- Undo 3734: the six functions as they were. Run before the undo of 3733, and after the undo of 3735 and later.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3734 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3734;
notify pgrst, 'reload schema';
