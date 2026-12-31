-- Undo 3923: the shared functions are put back as they were, the Fedrex parts go. The website before it goes first. Office expenses, no-dues marks and tax rates typed for Fedrex stay in their tables, unseen.
-- It stops while a Form 16A is recorded, so none is lost by it.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3923 and signature = '(done)') then raise exception '3923 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_form16a) then raise exception 'There are Form 16A records. Copy them out first. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3923 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.cfs_profit_cards(date, date), public.cfs_form16a_save(uuid, text, int, text, date, text, text), public.cfs_form16a_list(), public._cfs_no_dues_src(uuid, text);
drop table public.cfs_form16a;
delete from public.access_grants where key in ('cfs.office.view', 'cfs.office.use', 'cfs.nodues.view', 'cfs.nodues.use');
delete from public.access_catalogue where key in ('cfs.office.use', 'cfs.nodues.use');
delete from public.access_catalogue where key in ('cfs.office.view', 'cfs.nodues.view');
delete from public._functions_before where migration = 3923;
notify pgrst, 'reload schema';
