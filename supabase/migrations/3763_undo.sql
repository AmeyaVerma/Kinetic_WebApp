-- Undo 3763: the three functions as they were. No rate was changed, so nothing else goes back.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3763 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3763;
notify pgrst, 'reload schema';
