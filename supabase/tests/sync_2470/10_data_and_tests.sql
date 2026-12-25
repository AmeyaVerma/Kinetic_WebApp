-- Data shaped like live (21 Dec): bookings with text vessel/voyage, blank dates; fleet with old and new columns apart; agents without parties.
\set ON_ERROR_STOP 1
\set kl '''346b813c-572d-487a-ba55-e800f04753fd'''
\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set fx '''20a3e5df-6695-4991-9d50-5f7cadbd57f8'''

insert into vessels (id, tenant_id, name) values ('00000000-0000-0000-0000-0000000000a1', :kl, 'MSC ANNA'), ('00000000-0000-0000-0000-0000000000a2', :rks, 'MSC ANNA');
insert into vessel_voyages (id, tenant_id, vessel_id, voyage, pol_etd, pod_eta) values
  ('00000000-0000-0000-0000-0000000000b1', :kl, '00000000-0000-0000-0000-0000000000a1', 'V101', '2026-12-20', '2026-12-28'),
  ('00000000-0000-0000-0000-0000000000b2', :rks, '00000000-0000-0000-0000-0000000000a2', 'V101', '2026-12-20', '2026-12-28');
insert into empty_depots (id, tenant_id, name) values ('00000000-0000-0000-0000-0000000000d1', :kl, 'SPEEDY CFS'), ('00000000-0000-0000-0000-0000000000d2', :kl, 'GDL YARD');
insert into containers (id, tenant_id, container_no, status, fleet_status, port, current_port, depot, current_depot_id, size, container_type) values
  ('00000000-0000-0000-0000-0000000000c1', :kl, 'KLCU1000001', 'AVAILABLE', 'available', 'JEBEL ALI', 'BANDAR ABBAS', 'GDL YARD', '00000000-0000-0000-0000-0000000000d1', '20', 'HD'),
  ('00000000-0000-0000-0000-0000000000c2', :kl, 'KLCU1000002', 'Pickup by Shipper', 'empty_out', 'NHAVA SHEVA', 'NHAVA SHEVA', 'SPEEDY CFS', null, '20', 'HD'),
  ('00000000-0000-0000-0000-0000000000c3', :kl, 'KLCU1000003', 'Loaded Full', 'off_hire', 'SOHAR', null, null, null, '20', 'HD'),
  ('00000000-0000-0000-0000-0000000000c4', :kl, 'KLCU1000004', 'AVAILABLE', 'available', 'MUNDRA', 'MUNDRA', null, null, '40', 'HD');
-- old bookings: c2 on two bookings (latest 002), c1 on 001
insert into bookings (id, tenant_id, booking_ref, direction, vessel_name, voyage_no, pol, pod, container_nos, shipper, booking_party_id, booking_party_name) values
  ('00000000-0000-0000-0000-0000000000e1', :kl, 'KLNVO2627000001', 'Export', 'MSC ANNA', 'V101', 'NHAVA SHEVA', 'JEBEL ALI', '{KLCU1000001,KLCU1000002}', E'ACME EXPORTS\nPLOT 4, MIDC', null, null),
  ('00000000-0000-0000-0000-0000000000e2', :kl, 'KLNVO2627000002', 'Export', 'NEW STAR', 'NS7', 'NHAVA SHEVA', 'SOHAR', '{KLCU1000002}', null, null, null);
insert into agents (id, tenant_id, name) values ('00000000-0000-0000-0000-0000000000f1', :kl, 'GULF LINES LLC');
insert into ff_shipments (id, tenant_id, ref, vessel_id, voyage_id, workflow_status, customer_name) values
  ('00000000-0000-0000-0000-000000000011', :kl, 'KLF-1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1', 'Open', 'X');

\echo == apply 2470-2473
\i ../../migrations/2470_sync_kl_bookings_voyage_master.sql
\i ../../migrations/2471_sync_kl_fleet_and_booking_boxes.sql
\i ../../migrations/2472_sync_master_renames.sql
\i ../../migrations/2473_sync_fedrex_job_order_masters.sql
\i ../../migrations/2474_sync_rks_keydates_ticks.sql
\echo == apply again (must be safe to re-run)
\i ../../migrations/2470_sync_kl_bookings_voyage_master.sql
\i ../../migrations/2471_sync_kl_fleet_and_booking_boxes.sql
\i ../../migrations/2472_sync_master_renames.sql
\i ../../migrations/2473_sync_fedrex_job_order_masters.sql
\i ../../migrations/2474_sync_rks_keydates_ticks.sql
-- a ticked on-board step with a blank Key date on an RKS job (for backfill E)
insert into lifecycle_steps (id, code) values ('00000000-0000-0000-0000-0000000006a1', 'exp_sailed');
insert into ff_shipments (id, tenant_id, ref, booking_type) values ('00000000-0000-0000-0000-0000000006b1', :rks, 'RKS-E', 'Export');
alter table ff_lifecycle_ticks disable trigger user;
insert into ff_lifecycle_ticks (ff_shipment_id, step_id, done_on) values ('00000000-0000-0000-0000-0000000006b1', '00000000-0000-0000-0000-0000000006a1', '2026-12-05');
alter table ff_lifecycle_ticks enable trigger user;
\echo == backfill 2479
\i ../../migrations/2479_sync_backfill.sql

create temp table r (n serial, test text, ok boolean);
-- B: 001 linked to the existing voyage, dates taken; 002 linked to a new vessel + voyage
insert into r (test, ok) select 'B1 booking 001 linked to V101 with dates', voyage_id = '00000000-0000-0000-0000-0000000000b1' and etd::date = '2026-12-20' and eta::date = '2026-12-28' and vessel_id = '00000000-0000-0000-0000-0000000000a1' from bookings where booking_ref = 'KLNVO2627000001';
insert into r (test, ok) select 'B2 booking 002 linked to a new voyage NS7 on new vessel NEW STAR', exists (select 1 from vessel_voyages v join vessels s on s.id = v.vessel_id where v.id = b.voyage_id and v.voyage = 'NS7' and s.name = 'NEW STAR' and s.tenant_id = b.tenant_id) from bookings b where booking_ref = 'KLNVO2627000002';
-- A: fleet pairs
insert into r (test, ok) select 'A1 c1 old port = moves port, depot name = linked depot', port = 'BANDAR ABBAS' and depot = 'SPEEDY CFS' from containers where container_no = 'KLCU1000001';
insert into r (test, ok) select 'A2 c2 typed depot got its link', current_depot_id = '00000000-0000-0000-0000-0000000000d1' from containers where container_no = 'KLCU1000002';
insert into r (test, ok) select 'A3 c3 off-hire no longer reads Loaded Full; blank moves port filled', status = 'OFF HIRE' and current_port = 'SOHAR' from containers where container_no = 'KLCU1000003';
-- C: c2 out -> open allocation on the latest booking (002), and current booking; c1 -> released history on 001
insert into r (test, ok) select 'C1 c2 live on 002 and current booking = 002', exists (select 1 from booking_containers bc join bookings b on b.id = bc.booking_id where bc.container_id = c.id and bc.released_at is null and b.booking_ref = 'KLNVO2627000002') and c.current_booking_id = '00000000-0000-0000-0000-0000000000e2' from containers c where container_no = 'KLCU1000002';
insert into r (test, ok) select 'C2 c2 on 001 is released history', exists (select 1 from booking_containers bc where bc.container_id = '00000000-0000-0000-0000-0000000000c2' and bc.booking_id = '00000000-0000-0000-0000-0000000000e1' and bc.release_reason = 'history_backfill');
insert into r (test, ok) select 'C3 c1 history on 001, not live', not exists (select 1 from booking_containers where container_id = '00000000-0000-0000-0000-0000000000c1' and released_at is null);
insert into r (test, ok) select 'C4 booking lists unchanged by the backfill', (select container_nos from bookings where booking_ref = 'KLNVO2627000001') = '{KLCU1000001,KLCU1000002}';
-- D: agent linked to a new party
insert into r (test, ok) select 'E1 blank Key date filled from the tick', dsr_on_board = '2026-12-05' from ff_shipments where ref = 'RKS-E';
insert into r (test, ok) select 'D1 Kinetic agent got a party', party_id is not null and exists (select 1 from parties p where p.id = a.party_id and 'Agent' = any (p.roles)) from agents a where a.name = 'GULF LINES LLC';

-- Live behaviour as a staff user (auth.uid set; master inserts need the apply setting)
-- 1) ETA changed (on the vessel page: master-tab user, so no uid here) on the voyage -> open NVOCC booking and freight job follow
update vessel_voyages set pod_eta = '2026-12-30' where id = '00000000-0000-0000-0000-0000000000b1';
insert into r (test, ok) select 'L1 voyage ETA -> NVOCC booking', eta::date = '2026-12-30' from bookings where booking_ref = 'KLNVO2627000001';
insert into r (test, ok) select 'L2 voyage ETA -> freight job', pod_eta::date = '2026-12-30' from ff_shipments where ref = 'KLF-1';
-- 2) ETD changed on a booking by staff WITHOUT the master tab -> voyage master and the freight job
set test.uid = '00000000-0000-0000-0000-00000000000a';
update bookings set etd = '2026-12-21' where booking_ref = 'KLNVO2627000001';
insert into r (test, ok) select 'L3 booking ETD -> voyage master', pol_etd = '2026-12-21' from vessel_voyages where id = '00000000-0000-0000-0000-0000000000b1';
insert into r (test, ok) select 'L4 booking ETD -> freight job on same voyage', pol_etd::date = '2026-12-21' from ff_shipments where ref = 'KLF-1';
-- 3) new booking typed with a new vessel by staff -> added to master, no permission error
insert into bookings (tenant_id, booking_ref, direction, vessel_name, voyage_no, etd, eta, pol, pod) values (:kl, 'KLNVO2627000063', 'Export', 'blue whale', ' bw1 ', '2027-01-05', '2027-01-12', 'NHAVA SHEVA', 'JEBEL ALI');
insert into r (test, ok) select 'L5 new vessel+voyage added from the booking, dates kept on both', b.voyage_id is not null and v.pol_etd = '2027-01-05' and v.pod_eta = '2027-01-12' and b.vessel_name = 'BLUE WHALE' and b.voyage_no = 'BW1'
  from bookings b join vessel_voyages v on v.id = b.voyage_id where b.booking_ref = 'KLNVO2627000063';
-- 4) vessel renamed -> bookings and freight jobs
reset test.uid;
update vessels set name = 'MSC ANNA II' where id = '00000000-0000-0000-0000-0000000000a1';
insert into r (test, ok) select 'L6 vessel rename -> booking', vessel_name = 'MSC ANNA II' from bookings where booking_ref = 'KLNVO2627000001';
insert into r (test, ok) select 'L7 vessel rename -> freight job', vessel_name = 'MSC ANNA II' from ff_shipments where ref = 'KLF-1';
-- 5) fleet: event-style update of the new columns -> old ones follow; old form edit -> new follow
update containers set fleet_status = 'empty_out', current_port = 'MUNDRA', current_depot_id = null where container_no = 'KLCU1000004';
insert into r (test, ok) select 'L8 move -> old status and port', status = 'Pickup by Shipper' and port = 'MUNDRA' from containers where container_no = 'KLCU1000004';
update containers set status = 'UNDER REPAIRE', port = 'JEBEL ALI', depot = 'GDL YARD' where container_no = 'KLCU1000004';
insert into r (test, ok) select 'L9 form edit -> moves status, port, depot link', fleet_status = 'damaged' and current_port = 'JEBEL ALI' and current_depot_id = '00000000-0000-0000-0000-0000000000d2' from containers where container_no = 'KLCU1000004';
-- 6) allocation <-> list
update containers set status = 'AVAILABLE' where container_no = 'KLCU1000004';
insert into booking_containers (tenant_id, booking_id, container_id, size_group) select :kl, id, '00000000-0000-0000-0000-0000000000c4', '40GP' from bookings where booking_ref = 'KLNVO2627000063';
insert into r (test, ok) select 'L10 allocation -> booking list', 'KLCU1000004' = any (container_nos) from bookings where booking_ref = 'KLNVO2627000063';
update booking_containers set released_at = now(), release_reason = 'unallocated' where container_id = '00000000-0000-0000-0000-0000000000c4' and released_at is null;
insert into r (test, ok) select 'L11 unallocated -> off the list', not ('KLCU1000004' = any (container_nos)) from bookings where booking_ref = 'KLNVO2627000063';
update bookings set container_nos = array_append(container_nos, 'KLCU1000001') where booking_ref = 'KLNVO2627000063';
insert into r (test, ok) select 'L12 typed number -> allocation', exists (select 1 from booking_containers bc join bookings b on b.id = bc.booking_id where b.booking_ref = 'KLNVO2627000063' and bc.container_id = '00000000-0000-0000-0000-0000000000c1' and bc.released_at is null);
update bookings set container_details = (select jsonb_agg(d) filter (where d->>'containerNo' <> 'KLCU1000001') from jsonb_array_elements(container_details) d) where booking_ref = 'KLNVO2627000063';
insert into r (test, ok) select 'L13 typed number removed -> allocation released', not exists (select 1 from booking_containers bc join bookings b on b.id = bc.booking_id where b.booking_ref = 'KLNVO2627000063' and bc.container_id = '00000000-0000-0000-0000-0000000000c1' and bc.released_at is null);
-- 7) party rename -> booking shipper first line, freight job customer name (through a guard), draft invoice
insert into parties (id, tenant_id, legal_name, display_name, gstin) values ('00000000-0000-0000-0000-000000000021', :kl, 'ACME EXPORTS', 'ACME EXPORTS', '27AAAAA0000A1Z5');
update ff_shipments set booking_party_id = '00000000-0000-0000-0000-000000000021', customer_name = 'ACME EXPORTS' where ref = 'KLF-1';
insert into invoices (tenant_id, party_id, party_name, party_gstin, status) values (:kl, '00000000-0000-0000-0000-000000000021', 'ACME EXPORTS', '27AAAAA0000A1Z5', 'Draft'), (:kl, '00000000-0000-0000-0000-000000000021', 'ACME EXPORTS', '27AAAAA0000A1Z5', 'Approved');
set test.uid = '00000000-0000-0000-0000-00000000000a';
update parties set legal_name = 'ACME EXPORTS PVT LTD', display_name = 'ACME EXPORTS PVT LTD', gstin = '27AAAAA0000A1Z6' where id = '00000000-0000-0000-0000-000000000021';
reset test.uid;
insert into r (test, ok) select 'L14 party rename -> booking shipper, address kept', shipper = E'ACME EXPORTS PVT LTD\nPLOT 4, MIDC' from bookings where booking_ref = 'KLNVO2627000001';
insert into r (test, ok) select 'L15 party rename -> freight job customer (guarded)', customer_name = 'ACME EXPORTS PVT LTD' from ff_shipments where ref = 'KLF-1';
insert into r (test, ok) select 'L16 draft invoice follows, approved keeps', (select count(*) from invoices where party_name = 'ACME EXPORTS PVT LTD' and party_gstin = '27AAAAA0000A1Z6' and status = 'Draft') = 1 and (select count(*) from invoices where party_name = 'ACME EXPORTS' and status = 'Approved') = 1;
-- 8) port and line renames
insert into sea_ports (id, tenant_id, name) values ('00000000-0000-0000-0000-000000000031', :kl, 'JEBEL ALI');
update sea_ports set name = 'JEBEL ALI (DUBAI)' where id = '00000000-0000-0000-0000-000000000031';
insert into r (test, ok) select 'L17 port rename -> booking POD', pod = 'JEBEL ALI (DUBAI)' from bookings where booking_ref = 'KLNVO2627000001';
-- 9) Fedrex
insert into cfs_vessels (id, tenant_id, name) values ('00000000-0000-0000-0000-000000000041', :fx, 'EVER X');
insert into cfs_voyages (id, tenant_id, vessel_id, voyage, eta) values ('00000000-0000-0000-0000-000000000042', :fx, '00000000-0000-0000-0000-000000000041', '12E', '2026-12-24');
insert into cfs_job_orders (id, tenant_id, partner_code, voyage_id) values ('00000000-0000-0000-0000-000000000043', :fx, 'FTM', '00000000-0000-0000-0000-000000000042');
insert into r (test, ok) select 'F1 voyage picked -> vessel, voyage, ETA on the job order', vessel = 'EVER X' and voyage = '12E' and eta = '2026-12-24' and vessel_id = '00000000-0000-0000-0000-000000000041' from cfs_job_orders where id = '00000000-0000-0000-0000-000000000043';
update cfs_voyages set eta = '2026-12-26' where id = '00000000-0000-0000-0000-000000000042';
update cfs_vessels set name = 'EVER XL' where id = '00000000-0000-0000-0000-000000000041';
insert into r (test, ok) select 'F2 voyage ETA and vessel rename -> job order', eta = '2026-12-26' and vessel = 'EVER XL' from cfs_job_orders where id = '00000000-0000-0000-0000-000000000043';

select n, case when ok then 'ok' else 'FAIL' end as result, test from r order by n;
select count(*) filter (where not ok or ok is null) as failures from r;

\echo == undo 2479 then 2473 2472 2471 2470
\i ../../migrations/2479_undo.sql
\i ../../migrations/2474_undo.sql
\i ../../migrations/2473_undo.sql
\i ../../migrations/2472_undo.sql
\i ../../migrations/2471_undo.sql
\i ../../migrations/2470_undo.sql
select 'undo: c1 port back to JEBEL ALI' as check, port = 'JEBEL ALI' from containers where container_no = 'KLCU1000001';
select 'undo: E1 Key date blank again' as check, dsr_on_board is null from ff_shipments where ref = 'RKS-E';
