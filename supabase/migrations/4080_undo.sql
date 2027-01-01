-- Undo of 4080. Put the website back first. It holds no data.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4080) then raise exception '4080 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4080 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._rks_owed_seen(uuid);
delete from public._functions_before where migration = 4080;
notify pgrst, 'reload schema';
