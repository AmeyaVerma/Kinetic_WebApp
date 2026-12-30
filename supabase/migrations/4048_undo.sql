-- Undo of 4048: the debit note to an agent asks for the LUT number again. Notes already made stay.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4048) then raise exception '4048 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4048 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4048;
notify pgrst, 'reload schema';
