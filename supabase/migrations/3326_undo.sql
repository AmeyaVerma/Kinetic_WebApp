-- Undo 3326 (put the screen of before back first: it saved the booking in separate steps)
drop function if exists public.rks_new_booking(jsonb, jsonb);
