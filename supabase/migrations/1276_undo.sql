-- Undo for 1276: removes the rule that keeps customer_id equal to the booking party.
drop trigger if exists zz_ff_customer_follows_party on public.ff_shipments;
drop function if exists public.ff_customer_follows_party();

-- Optional: put back the two stale customer_id values exactly as they were on live on 17 Dec before 1276.
-- Only run these if you really want the old (wrong) links back: RKSF2627000036 pointed at NITCO LTD, KLF2627000001 at a test party.
-- do $$ begin
--   perform set_config('app.key_change', '1', true);
--   update public.ff_shipments set customer_id = '3a50ed25-951d-4c85-b3e6-6458e7178552' where ref = 'RKSF2627000036';
--   update public.ff_shipments set customer_id = 'af6873d7-8dfe-4557-a426-1390d35395d5' where ref = 'KLF2627000001';
--   perform set_config('app.key_change', '', true);
-- end $$;
