-- Undo 3403.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3403 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3403;
drop function if exists public._rks_money_steps_sync(uuid);
drop function if exists public._rks_open_sales(uuid);
