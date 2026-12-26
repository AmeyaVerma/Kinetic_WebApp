-- SQL 3474, included by rules-db.sql after the live bodies and 3472 are in.
alter table public.ff_shipments add closed_at timestamptz, add line_booking_no text, add port_of_loading_id uuid, add destination_port_id uuid, add customer_sheet_remark text, alter number_of_containers type text;
alter table public.ff_containers add discharged_on date, add port_out_on date, add fpod_in_on date, add fpod_out_on date, add cfs_in_on date, add cfs_out_on date, add empty_dropoff_on date, add empty_pickup_on date, add gate_in_on date;
create table public.lifecycle_steps (id uuid primary key, code text);
create table public.ff_lifecycle_ticks (ff_shipment_id uuid, step_id uuid, done_on date, unticked_at timestamptz, skipped boolean);
create table public.sea_ports (id uuid, name text, country text, created_at timestamptz default now()); insert into sea_ports values (u(900), 'Demoport', 'Italy');
\ir ../../supabase/migrations/3474_portal_customer_sheet.sql
\ir ../../supabase/migrations/3474_proof.sql
insert into parties (id, display_name) values (u(220), 'Sheet Co'); insert into profiles (id, name) values (u(60), 'Sheet login'); insert into portal_accounts (user_id, tenant_id, party_id, portal_role) values (u(60), u(100), u(220), 'Viewer');
insert into ff_shipments (id, tenant_id, ref, booking_party_id, booking_type, port_of_loading, destination, number_of_containers, line_booking_no, customer_sheet_remark, pol_etd) values
  (u(360), u(100), 'SH-OPEN', u(220), 'Import', 'demoport', 'Nhava Sheva', '2 x 20', 'LINE1', 'Rolled to next vessel', '2026-12-02'), (u(361), u(100), 'SH-ALLBACK', u(220), 'Import', 'demoport', 'X', '1', null, null, null),
  (u(362), u(100), 'SH-ONEOUT', u(220), 'Import', 'demoport', 'X', '2', null, null, '2026-12-01'), (u(363), u(100), 'SH-EXPORT', u(220), 'Export', 'Nhava Sheva', 'Nowhere', null, null, null, '2026-12-09');
insert into ff_shipments (id, tenant_id, ref, booking_party_id, booking_type, lc_closed, closed_at, workflow_status, on_hold, hold_reason) values (u(364), u(100), 'SH-CLOSED', u(220), 'Import', true, now(), null, false, null),
  (u(365), u(100), 'SH-CANCELLED', u(220), 'Import', false, null, 'Cancelled', false, null), (u(366), u(100), 'SH-HOLD', u(220), 'Import', false, null, null, true, 'Customs issue: officer X'), (u(367), u(100), 'SH-GONE', u(220), 'Import', false, null, null, true, 'Cancelled by customer');
insert into ff_containers (ff_shipment_id, container_no, empty_dropoff_on) values (u(361), 'A', current_date), (u(362), 'B', current_date), (u(362), 'C', null);
insert into lifecycle_steps values (u(910), 'imp_on_board'), (u(911), 'imp_invoice_raised'); insert into ff_lifecycle_ticks values (u(360), u(910), '2026-12-03', null, false), (u(360), u(911), '2026-12-04', null, false);
select who(60);
select ok('sheet: open bookings only, earliest ETD first', (select array_agg(e ->> 'ref') = array['SH-ONEOUT', 'SH-OPEN', 'SH-EXPORT', 'SH-HOLD'] from jsonb_array_elements(rks_portal_sheet()) e));
select ok('sheet: the staff columns, with the country', (select e ->> 'country' = 'ITALY' and e ->> 'booking_no' = 'LINE1' and (e ->> 'containers')::int = 2 and e ->> 'remark' = 'Rolled to next vessel' and e ->> 'fpod' = 'Nhava Sheva' from jsonb_array_elements(rks_portal_sheet()) e where e ->> 'ref' = 'SH-OPEN'));
select ok('sheet: no invoice step, no internal hold note', rks_portal_sheet()::text like '%imp_on_board%' and rks_portal_sheet()::text not like '%invoice%' and rks_portal_sheet()::text not like '%officer%' and rks_portal_sheet()::text like '%Customs issue%');
select who(21); select ok('sheet: another customer sees none of it', rks_portal_sheet()::text not like '%SH-%'); select who(3); select ok('sheet: staff do not use the portal call', rks_portal_sheet() = '[]');
\ir ../../supabase/migrations/3474_undo.sql
