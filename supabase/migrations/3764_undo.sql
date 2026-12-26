-- Undo 3764: typed dates move nothing in Fleet any more. The moves recorded so far stay: they carry the dates of the bookings.
set local lock_timeout = '5s';
drop trigger if exists zy_kl_fleet_follow on public.container_activity_marks;
drop trigger if exists a0_kl_typed_move_gives_way on public.container_events;
drop function if exists public.tg_kl_fleet_follow();
drop function if exists public.tg_kl_typed_move_gives_way();
drop function if exists public._kl_fleet_follow(uuid, text);
drop function if exists public._kl_typed_move_off(uuid, text);
drop function if exists public._kl_typed_dates(uuid, text);
drop function if exists public._kl_typed_note();
delete from public._functions_before where migration = 3764;
notify pgrst, 'reload schema';
