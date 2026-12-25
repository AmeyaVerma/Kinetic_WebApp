-- Undo 3382: everyone gets the same alerts and warnings again.
do $u$ declare r record; begin for r in select body from public._functions_before where migration = 3382 loop execute r.body; end loop; end $u$;
delete from public._functions_before where migration = 3382;
drop function if exists public.rks_hidden_alerts();
