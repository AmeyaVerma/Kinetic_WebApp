-- Undo 3566
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
select cron.unschedule('kl-box-warnings');
select cron.unschedule('kl-cutoff-reminders');
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3566 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3566;
delete from public.kl_settings where key = 'box_notices_from';
drop function if exists public.kl_box_warnings(), public.kl_cutoff_reminders(), public._kl_boxes_due(uuid, integer), public._kl_free_not_checked(uuid);
