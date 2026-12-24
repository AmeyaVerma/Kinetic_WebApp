-- Undo 3341: the notices and the bell as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3341 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3341;
drop function if exists public._container_notice_to(uuid, boolean);
drop function if exists public._container_alert_for(uuid, uuid, boolean, boolean);
drop function if exists public._free_days_not_set(uuid);
drop table if exists public.container_notice_people;
