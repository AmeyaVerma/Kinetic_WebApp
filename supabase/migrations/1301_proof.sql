-- 1301 proof (read only). Run before and after 1301_kl_move_to_iso_container_types.sql.
-- 1. Kinetic rows still naming an old type (before 17 Dec: 51, 0, 0, 0, 2, 1, 2; after: all 0)
with k as (select '346b813c-572d-487a-ba55-e800f04753fd'::uuid id),
     o as (select unnest(array['20 ft dry','20 ft FR','20 ft HC','20 ft OT','20 ft reefer','20 ft tank','20 ft ventilated','40 ft dry','40 ft FR',
                                '40 ft HC','40 ft HC OT','40 ft HC reefer','40 ft OT','40 ft reefer','40 ft tank','45 ft HC']) n)
select (select count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id where s.tenant_id = (select id from k) and c.size_type in (select n from o)) ff_containers,
       (select count(*) from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id where s.tenant_id = (select id from k) and r.container_type in (select n from o)) agent_rates,
       (select count(*) from public.ff_shipments where tenant_id = (select id from k) and container_type in (select n from o)) ff_type,
       (select count(*) from public.ff_shipments where tenant_id = (select id from k) and size_of_container in (select n from o)) ff_size,
       (select count(*) from public.bookings where tenant_id = (select id from k) and container_type in (select n from o)) nvocc_type,
       (select count(*) from public.bookings b where tenant_id = (select id from k) and jsonb_typeof(container_details) = 'array'
          and exists (select 1 from jsonb_array_elements(b.container_details) e where e->>'containerType' in (select n from o))) nvocc_boxes,
       (select count(*) from public.rks_booking_drafts d where tenant_id = (select id from k) and exists (select 1 from o where d.payload::text like '%"' || o.n || '"%')) drafts;
-- 2. Kinetic box rows by type (before: "20 ft dry" 51; after: 20GP 51)
select c.size_type, count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
 where s.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' group by 1 order by 1;
-- 3. NVOCC booking types (after: 025 20OT, 026 40HC with boxes 20GP|40OT, 027 20GP, 028 40HC, 030 40HC)
select booking_ref, container_type, size_of_container,
       (select string_agg(coalesce(e->>'containerType', ''), '|' order by o) from jsonb_array_elements(case when jsonb_typeof(container_details) = 'array' then container_details else '[]'::jsonb end) with ordinality x(e, o)) box_types
  from public.bookings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' order by 1;
-- 4. RKS and Fedrex untouched: counts of RKS rows (compare before/after; 17 Dec: RKS ff_containers 20GP rows unchanged)
select s.tenant_id, c.size_type, count(*) from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
 where s.tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd' group by 1, 2 order by 1, 2;
-- 5. Rows kept for undo (after: bookings/container_details 1, bookings/container_type 2, ff_containers 51, rks_booking_drafts 2)
select case when to_regclass('public._fix_1301') is null then 'no record table yet'
            else (xpath('/row/x/text()', query_to_xml('select string_agg(tbl || ''/'' || col || '' '' || n, '', '' order by tbl, col) x from (select tbl, col, count(*) n from public._fix_1301 group by 1, 2) z', false, true, '')))[1]::text end as fix_rows;
