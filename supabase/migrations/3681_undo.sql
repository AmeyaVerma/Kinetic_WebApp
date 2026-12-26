-- Undo 3681: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3681 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
update public.lifecycle_steps s set name = b.name, seq = b.seq, phase = b.phase from public._kl_steps_before b where b.step_id = s.id;
drop table public._kl_steps_before;
delete from public._functions_before where migration = 3681;
notify pgrst, 'reload schema';
