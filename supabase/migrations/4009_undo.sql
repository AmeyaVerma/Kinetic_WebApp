-- Undo 4009. The log of the server functions goes with it; it holds no business data.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
begin
  if not exists (select 1 from public._functions_before where migration = 4009 and signature = '(done)') then raise exception '4009 is not there. Nothing was changed.'; end if;
  if to_regprocedure('cron.unschedule(text)') is not null and exists (select 1 from cron.job where jobname = 'system-health') then perform cron.unschedule('system-health'); end if;
end $do$;
create or replace function public.erp_alive() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ok boolean := false;
begin
  begin -- the last hundred runs are read by their number, so a long job history costs nothing
    select exists (select 1 from (select d.status, d.start_time from cron.job_run_details d order by d.runid desc limit 100) x where x.status = 'succeeded' and x.start_time > now() - interval '30 minutes')
       and exists (select 1 from public.tenants limit 1) into v_ok;
  exception when others then v_ok := false; end;
  return jsonb_build_object('ok', v_ok, 'time', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'));
end $function$;
drop function public.system_health(), public.system_health_mailed(text[], text), public.system_health_check(boolean), public._health_to_mail(), public._job_gap(text), public._job_label(text);
drop table public.job_health_mail, public.job_health, public.job_log;
delete from public._functions_before where migration = 4009;
notify pgrst, 'reload schema';
