-- Undo 3686: the function bodies as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3686 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3686;
notify pgrst, 'reload schema';
