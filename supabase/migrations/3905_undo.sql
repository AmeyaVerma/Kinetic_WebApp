-- Undo 3905: the terminal is only on the job order again. The column goes only while it is empty, so nothing typed is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3905 and signature <> '(done)' loop execute r.body; end loop;
  if not exists (select 1 from public.cfs_voyages where terminal is not null) then alter table public.cfs_voyages drop column if exists terminal; end if;
end $u$;
delete from public._functions_before where migration = 3905;
notify pgrst, 'reload schema';
