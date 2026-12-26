-- Undo 3670: Kinetic keeps no new copies. The files already kept stay, and are still the ones that open while the switch is on.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3670 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3670;
notify pgrst, 'reload schema';
