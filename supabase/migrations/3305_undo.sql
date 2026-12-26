-- Undo 3305: the button that puts a payment into Zoho. The table stays: it records what was written to Zoho.
drop function if exists public.zoho_payment_done(uuid, text, text);
drop function if exists public.zoho_payment_clear(uuid, boolean);
drop function if exists public.zoho_payment_begin(uuid);
drop function if exists public.zoho_payment_state(uuid);
drop function if exists public._zoho_payment_stop(uuid, text);
