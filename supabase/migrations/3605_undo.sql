-- Undo 3605: each terminal handling line of Kinetic is compared alone with the number of containers again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3605 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3605;
