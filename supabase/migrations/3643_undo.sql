-- Undo 3643: the Finance functions read freight bookings only.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3643 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._fin_part(), public._fin_real(uuid), public._fin_nv(uuid);
delete from public._functions_before where migration = 3643;
notify pgrst, 'reload schema';
