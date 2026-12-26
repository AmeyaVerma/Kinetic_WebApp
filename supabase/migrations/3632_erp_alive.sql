-- A second run stops here and changes nothing; 3632_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3632 and signature = '(done)') then raise exception '3632 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3632 (A7: Y15): one tiny public answer for a watcher outside the ERP: is the database answering, and did the timed jobs run lately. It gives ok and the time, nothing else,
-- takes nothing and changes nothing. Setting up the watcher: docs/DOWN_ALERT.md. No service is connected.
create or replace function public.erp_alive() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ok boolean := false;
begin
  begin -- the last hundred runs are read by their number, so a long job history costs nothing
    select exists (select 1 from (select d.status, d.start_time from cron.job_run_details d order by d.runid desc limit 100) x where x.status = 'succeeded' and x.start_time > now() - interval '30 minutes')
       and exists (select 1 from public.tenants limit 1) into v_ok;
  exception when others then v_ok := false; end;
  return jsonb_build_object('ok', v_ok, 'time', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI'));
end $function$;
revoke all on function public.erp_alive() from public; grant execute on function public.erp_alive() to anon, authenticated;
comment on function public.erp_alive() is 'Public: ok and the time, for the down alert. 3632.';

insert into public._functions_before (migration, signature, body) values (3632, '(done)', 'select 1');
notify pgrst, 'reload schema';
