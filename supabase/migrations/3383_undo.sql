-- Undo 3383.
drop function if exists public.rks_delivery_orders();
drop function if exists public.rks_do_remind(uuid, text);
-- profiles.known_as is kept
