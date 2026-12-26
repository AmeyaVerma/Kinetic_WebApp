-- Undo 3450. Deploy the earlier sign-document first: the new one needs this function. Row security on the old copies stays on; nothing reads them.
drop function if exists public.signing_pin_attempt(uuid, int, int);
notify pgrst, 'reload schema';
