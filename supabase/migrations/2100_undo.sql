-- Undo 2100: takes the "not booked in Zoho" list away. Nothing else changed.
drop function if exists public.fin_zoho_late();
