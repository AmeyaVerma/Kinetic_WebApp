-- Undo 2470. Drops the triggers and functions. bookings.voyage_id is dropped too, so run 2479_undo.sql first if 2479 was run
-- (it puts the old vessel, voyage and date text back). Vessels and voyages that 2470 added to the master stay (they are real ones
-- that bookings named); 2479_undo.sql removes the ones that the backfill added.
begin;
drop trigger if exists ab_kl_booking_voyage_sync on public.bookings;
drop trigger if exists zz_kl_booking_voyage_push on public.bookings;
drop trigger if exists zz_kl_voyage_to_bookings on public.vessel_voyages;
drop trigger if exists zz_sync_vessel_name on public.vessels;
drop function if exists public.kl_booking_voyage_sync();
drop function if exists public.kl_booking_voyage_push();
drop function if exists public.kl_voyage_to_bookings();
drop function if exists public.sync_vessel_name();
drop function if exists public.kl_voyage_for(uuid, text, text, text, date, date, text, text);
drop index if exists public.bookings_voyage_id_idx;
alter table public.bookings drop column if exists voyage_id;
commit;
