-- Undo 3421. The reports, the "This is fine" list and the two new to-do columns stay; nothing is deleted.
select cron.unschedule('rks-weekly-check');
drop function if exists public.rks_check_say_fine(uuid), public.rks_check_undo_fine(uuid), public.rks_weekly_check(), public._rks_check_make(uuid, text, date), public._rks_check_health(uuid), public._rks_check_count(date, integer, integer);
drop policy if exists "the reader only" on public.rks_check_settings;
drop policy if exists "the reader only" on public.rks_check_reports;
drop policy if exists "the reader only" on public.rks_check_rows;
drop policy if exists "the reader only" on public.rks_check_fine;
revoke select on public.rks_check_settings, public.rks_check_reports, public.rks_check_rows, public.rks_check_fine from authenticated;
grant truncate, references, trigger on public.my_todos to authenticated;
