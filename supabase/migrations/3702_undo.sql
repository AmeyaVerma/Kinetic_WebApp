-- Undo 3702: the three functions as they were. "Line is paid" marks made meanwhile stay.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3702 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3702;
notify pgrst, 'reload schema';
