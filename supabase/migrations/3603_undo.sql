-- Undo 3603: the function bodies as they were before it.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3603 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3603;
