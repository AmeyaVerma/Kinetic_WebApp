-- Undo 3562. The list of numbers given and the "who gave the date" column stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists ac_guard_kl_box_date on public.container_activity_marks;
drop trigger if exists ac_guard_kl_step_date on public.booking_milestones;
drop trigger if exists ac_guard_kl_booking_values on public.bookings;
drop trigger if exists zz_kl_number_once on public.bookings;
drop trigger if exists zz_kl_number_once on public.bls;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3562 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3562;
drop function if exists public.guard_kl_box_date(), public.guard_kl_step_date(), public.guard_kl_booking_values(), public.kl_number_once(), public.kl_weight_problem(uuid), public.kl_set_box_dates(uuid, text, jsonb, text), public._kl_closed(uuid), public._kl_box_steps();
