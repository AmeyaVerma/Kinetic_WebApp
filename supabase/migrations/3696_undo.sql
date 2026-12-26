-- Undo 3696: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3696 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_hold_booking(uuid, text, text, boolean, boolean, boolean);
delete from public._functions_before where migration = 3696;
notify pgrst, 'reload schema';
