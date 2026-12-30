-- Undo 4031: the three functions are as they were before. No note and no invoice is changed.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4031 and signature = '(done)') then raise exception '4031 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4031 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4031;
notify pgrst, 'reload schema';
