-- Undo 3433: the booking's History as it was. The reasons stay on the ticks.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3433 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3433;
