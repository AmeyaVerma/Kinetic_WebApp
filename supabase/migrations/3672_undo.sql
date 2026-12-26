-- Undo 3672: a note on a Kinetic NVOCC booking asks for an approval before it is issued again. Notes already issued stay.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3672 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3672;
notify pgrst, 'reload schema';
