-- Undo 3402.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3402 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3402;
drop function if exists public._bl_bell(uuid, uuid, text);
drop function if exists public._bl_bell_text(uuid);
drop table if exists public.bl_notice_people;
