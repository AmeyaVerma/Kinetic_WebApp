-- Undo 3564. Bookings it closed stay closed and boxes it set free stay free; the notes stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
select cron.unschedule('kl-booking-upkeep');
drop trigger if exists zz_kl_close_frees_boxes on public.booking_milestones;
drop trigger if exists ad_guard_kl_close on public.booking_milestones;
drop function if exists public.kl_close_frees_boxes(), public.guard_kl_close(), public.kl_auto_close_switch(boolean), public.kl_auto_close_is_on(), public.kl_auto_close(), public.kl_close_list(), public.kl_close_many(uuid[], text), public.kl_close_state(uuid), public._kl_close_state(uuid);
delete from public._functions_before where migration = 3564 and signature = '(done)';
