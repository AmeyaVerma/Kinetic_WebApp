-- Undo 3414.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3414 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3414;
drop function if exists public._eta_moves(uuid, timestamptz);
