-- Undo 3678. The table is dropped only while no check has been saved in it.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3678 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3678;
drop function if exists public.save_nv_bl_check(uuid, jsonb, text), public._nv_house_facts(uuid), public._bl_num(text);
do $c$ declare n int := 0; begin if to_regclass('public.nv_bl_checks') is not null then execute 'select count(*) from public.nv_bl_checks' into n; if n = 0 then drop table public.nv_bl_checks; end if; end if; end $c$;
notify pgrst, 'reload schema';
