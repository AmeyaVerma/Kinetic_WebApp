-- Undo 3441. The summaries already made and the new columns stay; nothing is deleted.
select cron.unschedule('rks-morning-summary');
drop function if exists public.rks_morning_refresh(), public.rks_morning_opened(uuid), public.rks_morning_summary(), public._rks_morning_make(uuid, date, boolean), public._rks_morning_facts(uuid, date);
