-- Undo 3343.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3343 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3343;
drop function if exists public.ff_has_invoice(uuid);
