-- Undo 3381: no SI and VGM reminders. Cut-offs already typed stay on the bookings.
select cron.unschedule('rks-cutoff-reminders');
drop function if exists public.rks_cutoff_reminders();
