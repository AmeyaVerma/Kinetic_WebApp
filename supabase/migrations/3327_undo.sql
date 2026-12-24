-- Undo 3327
select cron.unschedule('rks-booking-upkeep');
drop function if exists public.rks_booking_upkeep();
