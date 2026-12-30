-- Undo of 4057. No booking is changed.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4057) then raise exception '4057 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4057 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._ff_terms_missing(jsonb);
delete from public._functions_before where migration = 4057;
notify pgrst, 'reload schema';
