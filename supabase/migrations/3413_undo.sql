-- Undo 3413.
drop function if exists public.zoho_jobs_late();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3413 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3413;
