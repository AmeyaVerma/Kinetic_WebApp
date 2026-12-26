-- Undo 3605: each terminal handling line of Kinetic is compared alone with the number of containers again.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3605 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3605;
