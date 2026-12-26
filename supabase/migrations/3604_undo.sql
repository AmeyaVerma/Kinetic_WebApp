-- Undo 3604: a BL of Kinetic waits for a charge line on the booking again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3604 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3604;
