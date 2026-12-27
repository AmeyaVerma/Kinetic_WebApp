-- Undo 4007: the three functions as they were, the queue, the pause and the locks gone. Put the earlier zoho-invoice function back first.
-- Stops when invoices or bills still wait in the queue: send those by hand first, so that none is forgotten.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
declare r record; n int;
begin
  if not exists (select 1 from public._functions_before where migration = 4007 and signature = '(done)') then raise exception '4007 is not there. Nothing was changed.'; end if;
  select count(*) into n from public.zoho_push_queue;
  if n > 0 then raise exception '% push(es) still wait for Zoho. Send them first. Nothing was changed.', n; end if;
  if to_regprocedure('cron.unschedule(text)') is not null and exists (select 1 from cron.job where jobname = 'zoho-queue') then perform cron.unschedule('zoho-queue'); end if;
  for r in select body from public._functions_before where migration = 4007 and signature <> '(done)' loop execute r.body; end loop;
end $do$;
drop function public.zoho_queue_tick(), public.zoho_queue_refused(uuid, text), public.zoho_queue_begin(uuid), public.zoho_queue_done(uuid), public.zoho_queue_add(uuid, text, uuid, boolean, text, uuid, text),
  public.zoho_health_note(uuid, text), public.zoho_push_release(uuid, uuid), public.zoho_push_hold(uuid, uuid), public._zoho_push_lock(text, uuid);
drop table public.zoho_push_queue, public.zoho_health, public.zoho_push_locks;
delete from public._functions_before where migration = 4007;
notify pgrst, 'reload schema';
