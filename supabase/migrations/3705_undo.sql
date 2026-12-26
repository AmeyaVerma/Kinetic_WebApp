-- Undo 3705: the view as it was.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3705 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3705;
