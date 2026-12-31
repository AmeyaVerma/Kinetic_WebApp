-- Undo 3924: En-Block takes the free days of the tariff again and an invoice keeps no free and paid days (they can be worked out from its dates). The website before it goes first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3924 and signature = '(done)') then raise exception '3924 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3924 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_jo_type_free_days on public.cfs_job_orders; drop function public.cfs_jo_type_free_days();
alter table public.cfs_invoice_containers drop column free_days, drop column paid_days;
delete from public._functions_before where migration = 3924;
notify pgrst, 'reload schema';
