-- 1019 RKS data change (Ameya, 14 Dec): "Set all existing booking's container types to 20GP".
-- RKS ONLY, data only, no code. Runs only on Ameya's yes.
-- What it changes (counted on live, 14 Dec):
--   Containers (ff_containers.size_type): 31 rows on 9 bookings. 24 are already 20GP. 7 change:
--     2 x "40'" (RKSF2627000040, RKSF2627000042), 2 x "20'" (RKSF2627000041, RKSF2627000043), 3 blank (RKSF2627000046 x2, RKSF2627000034).
--   Bookings (ff_shipments.size_of_container): all 50 RKS bookings, closed ones included. Today 3 say "40'", 3 say "20'", 44 are blank.
-- The history row for each changed booking is written by the usual audit triggers.

update public.ff_containers c set size_type = '20GP'
  from public.ff_shipments s
 where s.id = c.ff_shipment_id and public.is_rks_tenant(s.tenant_id) and s.deleted_at is null
   and c.size_type is distinct from '20GP';

update public.ff_shipments s set size_of_container = '20GP'
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null
   and s.size_of_container is distinct from '20GP';
