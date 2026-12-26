-- Undo 3644: the lists behind a figure read freight only.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3644 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3644;
notify pgrst, 'reload schema';
