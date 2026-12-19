-- Undo 1710: drops kl_roll_over, _kl_noon_ist and kl_rollovers. Bookings keep the vessel and ETA they were rolled to.
begin;
drop function if exists public.kl_roll_over(uuid, int, text, text, text, text, text, date, date, text, text, text, text);
drop function if exists public._kl_noon_ist(date);
drop table if exists public.kl_rollovers;
commit;
