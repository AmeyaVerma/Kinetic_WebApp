-- Undo 3736: the three functions as they were. Run before the undo of 3735.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3736 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
alter function public._kl_mnr_boxes(uuid, uuid) reset jit;
delete from public._functions_before where migration = 3736;
notify pgrst, 'reload schema';
