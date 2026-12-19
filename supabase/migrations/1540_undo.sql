-- 1540 undo: puts party_ledger back to its 1268 version and removes what 1540 added.
-- Run only if 1540 was applied. Advances recorded after 1540 are lost by this undo (export them first).
drop function if exists public.party_advance_apply(uuid, uuid, numeric);
drop function if exists public.party_advance_void(uuid, text);
drop function if exists public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text);
drop function if exists public._advance_gate(text);
drop function if exists public._advance_unapplied(uuid);
drop table if exists public.party_advance_uses;
drop table if exists public.party_advances;
-- then re-run the party_ledger function from 1268_parties_gst_treatment_ledger.sql (section 4) as it stands
drop function if exists public.vendor_bill_parties(uuid);
drop function if exists public.party_name_key(text);
