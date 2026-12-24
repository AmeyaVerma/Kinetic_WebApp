-- Undo 3340: every function as it was before it. Undo 3345 to 3341 first. A later migration that patched one of these is undone too.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3340 loop execute r.body; end loop;
end $u$;
drop trigger if exists zz_do_valid_moves_containers on public.ff_shipments;
drop function if exists public.do_valid_moves_containers();
drop function if exists public._container_days(uuid, boolean, uuid);
drop table if exists public._functions_before;
