-- 3399 DATA (RKS audit F64, F88, F171). Run after 3390 to 3394. Records changed, with the old values. Each line changes only a record that still has the old value.
--  RKSF2627000025  gross weight 97240 -> 119600, the figure it had before four of its five containers got a weight (19 Dec); its fifth container still has no weight
--  RKSF2627000033  ETA in the second field 20/01/2027 -> 08/01/2027, the ETA of its sailing and of the first field (no "New ETA" message goes to the customer for this)
--  RKSF2627000008  the three "1 container past the last day" notices of 24 Dec are marked read: MSBU1345186 went back on 23 Dec, its last day
update public.ff_shipments set gross_weight_kg = '119600' where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and ref = 'RKSF2627000025' and gross_weight_kg = '97240' and net_weight_kg = 119600;
alter table public.ff_shipments disable trigger portal_ff_events;
update public.ff_shipments set eta = pod_eta where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and ref = 'RKSF2627000033' and eta::date = '2027-01-20' and pod_eta::date = '2027-01-08';
alter table public.ff_shipments enable trigger portal_ff_events;
update public.notifications n set read_at = now(), title = 'Returned: ' || n.title from public.ff_shipments s
 where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and s.ref = 'RKSF2627000008' and n.tenant_id = s.tenant_id and n.type = 'detention_started' and n.read_at is null and n.link = '/mnr-tracking/' || s.id
   and n.title = '1 container past the last day: RKSF2627000008' and exists (select 1 from public.ff_containers c where c.ff_shipment_id = s.id and c.container_no = 'MSBU1345186' and c.empty_dropoff_on is not null);
