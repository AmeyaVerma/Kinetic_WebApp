-- Undo 4021: Reuse booking refuses net weight, POD ETD and terminal again.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4021 and signature = '(done)') then raise exception '4021 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4021 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4021;
notify pgrst, 'reload schema';
