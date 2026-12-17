-- Proof for 1276, run before and after. Read only.
-- 1. RKS rows still saying "20 ft dry" (before on 17 Dec: 22, 4, 0, 0, 0; after: all 0)
with r as (select id from public.tenants where name = 'RKS Global Logistics')
select (select count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id where s.tenant_id = (select id from r) and c.size_type = '20 ft dry') containers,
       (select count(*) from public.ff_agent_rates a join public.ff_shipments s on s.id = a.ff_shipment_id where s.tenant_id = (select id from r) and a.container_type = '20 ft dry') agent_rates,
       (select count(*) from public.ff_shipments where tenant_id = (select id from r) and container_type = '20 ft dry') booking_type,
       (select count(*) from public.ff_shipments where tenant_id = (select id from r) and size_of_container = '20 ft dry') booking_size,
       (select count(*) from public.rks_booking_drafts where tenant_id = (select id from r) and payload::text like '%"20 ft dry"%') drafts;
-- 2. RKS container types not in RKS's own master (after: no rows)
select c.size_type, count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
 where s.tenant_id = (select id from public.tenants where name = 'RKS Global Logistics') and coalesce(c.size_type, '') <> ''
   and not exists (select 1 from public.container_types t where t.tenant_id = s.tenant_id and t.name = c.size_type) group by 1;
-- 3. Kinetic's own "20 ft dry" master row is untouched (true before and after)
select exists (select 1 from public.container_types t join public.tenants n on n.id = t.tenant_id where n.name = 'Kinetic Line' and t.name = '20 ft dry' and t.active) kinetic_type_kept;
-- 4. Counts that must not change
select (select count(*) from public.ff_containers) containers, (select count(*) from public.ff_agent_rates) agent_rates,
       (select count(*) from public.ff_shipments) bookings, (select count(*) from public.rks_booking_drafts) drafts;
-- 5. Rows kept for undo (after: ff_agent_rates 4, ff_containers 22)
select tbl, count(*) from public._fix_1276 group by 1 order by 1;
