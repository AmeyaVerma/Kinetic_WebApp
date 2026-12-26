-- Undo 3563: the status words as they were (from the recorded moves only).
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3563 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3563;
drop function if exists public.kl_stages(uuid[]), public._kl_stages(uuid, uuid[]), public._kl_boxes(uuid, uuid[]);
