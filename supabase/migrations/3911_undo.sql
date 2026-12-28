-- Undo 3911. A storage table for a kind of job order that was already entered stays in the list and does no harm (no invoice reads it). The website before 3911 works after this.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3911 and signature = '(done)') then raise exception '3911 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3911 and signature <> '(done)' loop execute r.body; end loop;
  drop function public._cfs_free_days(uuid, date);
  if not exists (select 1 from public.cfs_tariffs where standard_for is not null) then drop index public.cfs_tariffs_one_standard; alter table public.cfs_tariffs drop column standard_for; end if;
end $u$;
delete from public._functions_before where migration = 3911;
notify pgrst, 'reload schema';
