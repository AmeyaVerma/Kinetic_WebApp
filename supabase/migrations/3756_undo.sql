-- Undo 3756: sending a proforma for approval as it was.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3756 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3756;
notify pgrst, 'reload schema';
