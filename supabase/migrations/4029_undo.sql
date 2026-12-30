-- Undo 4029: the check as it was, without the date and rate lines. The website may stay.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4029 and signature = '(done)') then raise exception '4029 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4029 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4029;
notify pgrst, 'reload schema';
