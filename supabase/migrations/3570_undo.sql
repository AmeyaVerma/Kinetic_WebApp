-- Undo 3570
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3570 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3570;
