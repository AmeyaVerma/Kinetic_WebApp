-- Undo 2490: the forecast function is new, so undo only drops it.
drop function if exists public.kl_box_forecast(integer);
