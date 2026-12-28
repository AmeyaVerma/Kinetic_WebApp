-- Undo 4008. Stops when a request is on record, answered or not: that record must be kept.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
begin
  if not exists (select 1 from public._functions_before where migration = 4008 and signature = '(done)') then raise exception '4008 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.data_requests) then raise exception 'There are data requests on record. Copy them out first. Nothing was changed.'; end if;
  if to_regprocedure('cron.unschedule(text)') is not null and exists (select 1 from cron.job where jobname = 'data-requests-due') then perform cron.unschedule('data-requests-due'); end if;
end $do$;
drop function public.data_requests_remind(), public.data_request_answer(uuid, boolean, text), public.data_request_log(text, text, text, text, text, text, date), public.portal_data_request(text, text),
  public._data_request_add(uuid, text, text, uuid, text, text, text, text, date, text);
drop table public.data_requests;
delete from public._functions_before where migration = 4008;
notify pgrst, 'reload schema';
