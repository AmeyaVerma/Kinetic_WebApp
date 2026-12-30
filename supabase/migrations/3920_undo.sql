-- Undo 3920: a late TDS declaration holds nothing back, and any file can be put as the declaration again. The website before it goes first. Files, payments and the written answers stay;
-- the moment a tax invoice was made is lost, its date stays.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3920 and signature = '(done)') then raise exception '3920 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3920 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.cfs_tds_check(uuid, text, text, text, text, jsonb, text), public.cfs_tds_pending(), public.cfs_tds_hold(uuid), public.cfs_tds_format(uuid), public._cfs_tds_against(text, text, public.cfs_invoices), public._cfs_tds_late(uuid, uuid, uuid),
  public._cfs_tds_open(uuid), public._cfs_tds_made(public.cfs_invoices), public._cfs_tds_date_on(text, date), public._cfs_tds_near(numeric[], numeric, numeric), public._cfs_tds_amounts(text);
alter table public.cfs_invoices drop column issued_at;
delete from public._functions_before where migration = 3920;
notify pgrst, 'reload schema';
