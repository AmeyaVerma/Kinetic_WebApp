-- Undo 4036: the CRO, port, TDR and repair checks as they were. Nothing saved in between is changed. The website may stay as it is.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4036 and signature = '(done)') then raise exception '4036 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4036 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4036;
drop function if exists public._kl_seal_short(uuid, uuid, uuid, text, integer);
drop function if exists public._kl_one_port(text);
notify pgrst, 'reload schema';
