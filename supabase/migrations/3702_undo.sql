-- Undo 3702 (after undoing 3720 and 3714 to 3710): every function as it was. Logins, papers and the activity record stay.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3702 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3702;
notify pgrst, 'reload schema';
