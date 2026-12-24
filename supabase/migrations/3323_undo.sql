-- Undo 3323
drop trigger if exists ac_guard_ff_dates on public.ff_shipments;
drop trigger if exists ac_guard_voyage_dates on public.vessel_voyages;
drop trigger if exists ac_guard_ff_tick_date on public.ff_lifecycle_ticks;
drop trigger if exists ac_guard_ff_container_dates on public.ff_containers;
drop function if exists public.guard_ff_dates();
drop function if exists public.guard_voyage_dates();
drop function if exists public.guard_ff_tick_date();
drop function if exists public.guard_ff_container_dates();
drop function if exists public._far_date(date);
drop function if exists public._day(date);
