-- Takes 4085 back. Bookings made by quick booking stay, with the rates already filled from them; the sells not carried yet are kept in _data_before_4085_undo_quick.
set local lock_timeout = '5s';
drop trigger zzz_quick_carry on public.ff_containers;
drop trigger zzz_quick_carry on public.ff_shipments;
drop trigger zzz_quick_carry on public.bookings;
drop function public.quick_sell(uuid), public.quick_bookings_open(uuid), public.tg_quick_carry(), public._quick_carry(uuid, uuid), public.quick_booking(jsonb), public._quick_missing(uuid, uuid);
create table if not exists public._data_before_4085_undo_quick as select * from public.quick_bookings;
alter table public._data_before_4085_undo_quick enable row level security;
revoke all on public._data_before_4085_undo_quick from public, anon, authenticated;
drop table public.quick_bookings;
delete from public._functions_before where migration = 4085;
notify pgrst, 'reload schema';
