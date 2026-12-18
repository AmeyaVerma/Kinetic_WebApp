-- 1267 undo: removes the two invoice Bill-to functions. Parties already added or filled through them stay as they are
-- (they are ordinary party rows; change them in the Parties master if needed).
drop function if exists public.invoice_party_fill_tax(uuid, text, text);
drop function if exists public.invoice_party_add(text, text, text);
