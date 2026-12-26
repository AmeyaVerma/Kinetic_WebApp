-- Undo 3642: the profit functions ask again whether the company is RKS.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3642 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3642;
notify pgrst, 'reload schema';
