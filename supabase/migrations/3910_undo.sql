-- Undo 3910. Stops when anyone at Fedrex has accepted, or an Admin changed the text: that record must be kept. To stop asking then, take back the website only.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare v_t uuid := (select id from public.tenants where portal_code = 'fedrex'); begin
  if not exists (select 1 from public._functions_before where migration = 3910 and signature = '(done)') then raise exception '3910 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.staff_terms_acceptances where tenant_id = v_t) or exists (select 1 from public.staff_terms where tenant_id = v_t and no > 1) then raise exception 'Fedrex staff have accepted the terms, or the text was changed. That record is kept. Nothing was changed.'; end if;
  alter table public.staff_terms disable trigger staff_terms_kept;
  delete from public.staff_terms where tenant_id = v_t;
  alter table public.staff_terms enable trigger staff_terms_kept;
  if to_regprocedure('cron.unschedule(text)') is not null then perform cron.unschedule('cfs-data-requests-due'); end if;
end $u$;
drop function public.cfs_data_requests_remind();
delete from public._functions_before where migration = 3910;
notify pgrst, 'reload schema';
