-- Undo 4042: a rejection tells only the person who sent the proforma, as before. Notices already given stay.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4042 and signature = '(done)') then raise exception '4042 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4042 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4042;
notify pgrst, 'reload schema';
