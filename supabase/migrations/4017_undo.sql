-- Undo 4017: every import that stays at its port of discharge needs a job order again.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4017 and signature = '(done)') then raise exception '4017 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4017 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._needs_job_order(text, text);
delete from public._functions_before where migration = 4017;
notify pgrst, 'reload schema';
