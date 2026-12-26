-- Undo 3632: no public answer
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3632 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3632;
drop function if exists public.erp_alive();
notify pgrst, 'reload schema';
