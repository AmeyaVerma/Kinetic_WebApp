-- Undo 2474.
begin;
drop trigger if exists zz_ff_tick_to_keydate on public.ff_lifecycle_ticks;
drop trigger if exists zz_ff_keydate_to_tick on public.ff_shipments;
drop function if exists public.ff_tick_to_keydate();
drop function if exists public.ff_keydate_to_tick();
drop function if exists public.ff_keydate_col(text, text);
commit;
