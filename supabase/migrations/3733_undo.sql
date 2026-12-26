-- Undo 3733: the three functions as they were. Run before the undo of 3730, 3661, 3660, 3648, 3640 and 3626.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3733 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_slot_cost_in(uuid);
delete from public._functions_before where migration = 3733;
notify pgrst, 'reload schema';
