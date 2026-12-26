-- Undo 3663: the bank lists as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3663 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3663;
drop function if exists public._bank_nv_search(uuid, text);
notify pgrst, 'reload schema';
