-- Undo for 1350: removes the D&D tariff history (the rows recorded so far are dropped with the table).
drop trigger if exists kl_dnd_tariff_log on public.dnd_tariffs;
drop trigger if exists kl_dnd_slab_log on public.dnd_tariff_slabs;
drop function if exists public.kl_dnd_tariff_log();
drop table if exists public.dnd_tariff_history;
