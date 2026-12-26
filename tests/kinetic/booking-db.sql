-- The Kinetic booking pages of round two (3680 to 3699) as the real people on a LOCAL copy with every migration. Made-up bookings; rolled back.
--   psql -h /var/run/postgresql -d <copy> -f tests/kinetic/booking-db.sql
\ir release-rule-db/head.sql
begin;
select pg_temp.pg();
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
\set R '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
create or replace function pg_temp.is(what text, got text, want text) returns text language sql as $$ select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || what || ' [' || left(coalesce(got, 'nothing'), 300) || case when got is distinct from want then ', wanted ' || coalesce(want, 'nothing') else '' end || ']' $$;
create or replace function pg_temp.sw(k text, v boolean) returns void language sql as $$ update public.kl_settings set value = to_jsonb(v) where key = k $$;

\echo == C1 the top of a freight booking
set local session_replication_role = replica;
insert into ff_shipments (id, tenant_id, ref, booking_type, mode, lc_v3, hbl_freight_terms, customer_name) values
  ('00000000-0000-4000-8000-00000000f001', :K, 'TF-IMP', 'Import', 'Sea FCL', true, 'Prepaid', 'TEST ONE'), ('00000000-0000-4000-8000-00000000f002', :K, 'TF-EXP', 'Export', 'Sea FCL', true, 'Collect', 'TEST ONE'),
  ('00000000-0000-4000-8000-00000000f003', :K, 'TF-OPEN', 'Import', 'Sea FCL', true, null, 'TEST ONE');
set local session_replication_role = origin;
insert into pg_temp.t values ('fimp', '00000000-0000-4000-8000-00000000f001'), ('fexp', '00000000-0000-4000-8000-00000000f002'), ('fopen', '00000000-0000-4000-8000-00000000f003');
create or replace function pg_temp.gl(b text, k text) returns text language sql as $$ select rks_booking_glance(pg_temp.g(b)) ->> k $$;
select pg_temp.me('chi');
select pg_temp.is('import, Prepaid: the agent collects', pg_temp.gl('fimp', 'agent_collects'), 'true'); select pg_temp.is('and no freight invoice is missed', pg_temp.gl('fimp', 'freight_missing'), 'false'); select pg_temp.is('the local one is', pg_temp.gl('fimp', 'local_missing'), 'true');
select pg_temp.is('export, Collect: the agent collects', pg_temp.gl('fexp', 'agent_collects'), 'true'); select pg_temp.is('terms missing are said', pg_temp.gl('fopen', 'terms_missing'), 'true');
select pg_temp.t('chi', 'marks the agent''s confirmation', format('select kl_agent_collected(null, %L, current_date)', pg_temp.g('fimp')), '');
select pg_temp.is('and it shows', (pg_temp.gl('fimp', 'agent_on') is not null)::text, 'true');
select pg_temp.pg();
select pg_temp.is('the glance and the DO rule say the same', (_rks_do_block_reason(pg_temp.g('fimp')) like '%agent%')::text, 'false');
select pg_temp.pg();
select pg_temp.is(ref || ': the 8 phases add up to every step asked for', (select count(*) filter (where phase between 1 and 8) || ' of ' || count(*) from ff_steps_raw(f.id) where not optional), (select count(*) || ' of ' || count(*) from ff_steps_raw(f.id) where not optional)) from ff_shipments f where tenant_id = :K and booking_type is not null;
select pg_temp.sw('booking_top', false); select pg_temp.me('chi'); select pg_temp.is('switched off: no answer, as before', rks_booking_glance(pg_temp.g('fimp'))::text, null); select pg_temp.pg(); select pg_temp.sw('booking_top', true);
select pg_temp.is('Kinetic is still not RKS', is_rks_tenant(:K)::text, 'false');

\echo == C2, C3 the top of an NVOCC booking
set local session_replication_role = replica;
insert into bookings (id, tenant_id, booking_ref, module, direction, container_qty, etd, eta, freight_terms, pol, pod)
  select ('00000000-0000-4000-8000-0000000b00'||to_char(i,'FM00'))::uuid, :K, 'TN-'||i, 'nvocc', case when i < 8 then 'Export' else 'Import' end, 1, now() + case when i = 9 then interval '-9 days' else interval '9 days' end, now() + interval '30 days', 'Prepaid', 'Nhava Sheva', 'Jebel Ali' from generate_series(0, 9) i;
insert into containers (id, tenant_id, container_no, status, size) select ('00000000-0000-4000-8000-0000000c00'||to_char(i,'FM00'))::uuid, :K, 'TSTU00000'||to_char(i,'FM00'), 'Active', '20' from generate_series(0, 9) i;
insert into booking_containers (tenant_id, booking_id, container_id, size_group) select :K, ('00000000-0000-4000-8000-0000000b00'||to_char(i,'FM00'))::uuid, ('00000000-0000-4000-8000-0000000c00'||to_char(i,'FM00'))::uuid, '20' from generate_series(0, 9) i;
-- booking i has reached stage i: every container date up to that stage, and the House BL out from stage 4
insert into container_activity_marks (tenant_id, booking_id, key, container_no, completed_at)
  select :K, ('00000000-0000-4000-8000-0000000b00'||to_char(i,'FM00'))::uuid, k.key, 'TSTU00000'||to_char(i,'FM00'), now() - interval '40 days' + k.st * interval '3 days'
  from generate_series(0, 7) i join (values ('gate_out',1),('gate_in',2),('vessel_sailed',3),('discharge',5),('delivery',6),('empty_return',7)) k(key, st) on k.st <= i;
insert into booking_milestones (tenant_id, booking_id, key, completed_at) select :K, ('00000000-0000-4000-8000-0000000b00'||to_char(i,'FM00'))::uuid, 'lc_hbl_released', now() - interval '27 days' from generate_series(4, 7) i;
set local session_replication_role = origin;
insert into pg_temp.t select 'n'||i, ('00000000-0000-4000-8000-0000000b00'||to_char(i,'FM00'))::uuid from generate_series(0, 9) i;
create or replace function pg_temp.kg(b text, k text) returns text language sql as $$ select kl_booking_glance(pg_temp.g(b)) ->> k $$;
select pg_temp.me('chi');
select pg_temp.is('export at stage '||i||': the ship is there', pg_temp.kg('n'||i, 'stage_no'), i::text) from generate_series(0, 7) i;
select pg_temp.is('a planned date that has passed never moves the ship', pg_temp.kg('n9', 'stage_no'), '0'); select pg_temp.is('it is asked for', (pg_temp.kg('n9', 'ask') is not null)::text, 'true');
select pg_temp.is('no amount, rate or cost in the answer', (select string_agg(k, ',') from jsonb_object_keys(kl_booking_glance(pg_temp.g('n3'))) k where k ~ 'amount|total|buy|sell|cost|profit|margin|rate'), null);
select pg_temp.pg(); select pg_temp.sw('nv_booking_top', false); select pg_temp.sw('nv_glance', false); select pg_temp.me('chi');
select pg_temp.is('switched off: no answer', kl_booking_glance(pg_temp.g('n3'))::text, null);
select pg_temp.pg(); select pg_temp.sw('nv_booking_top', true); select pg_temp.sw('nv_glance', true);
select pg_temp.is('nobody signed in: refused', has_function_privilege('anon', 'kl_booking_glance(uuid)', 'execute')::text, 'false');

\echo == C4 Pass to, your turn, alerts by job
create or replace function pg_temp.bell(who text, k text) returns text language sql as $$ select count(*)::text from notifications n where n.user_id = pg_temp.g(who) and n.type = k and n.created_at >= now() $$;
select pg_temp.pg();
insert into pg_temp.t values ('uchi', '0137b53c-1264-43df-82ca-938a564fc977'), ('udha', '8b16fab2-7df4-442e-adf7-4275c75bc2cd'), ('usud', 'be7d3715-3883-4584-82d2-323e96d64cc8'), ('usid', '594349ec-eea9-40e1-82c9-3cf75ec36ac2') on conflict do nothing;
select pg_temp.is('no old booking rang on the day it went in', count(*)::text, '0') from notifications where type = 'next_move' and tenant_id = :K;
select pg_temp.me('chi');
select pg_temp.is('colleagues who may open it: no test login, nobody on the MD view, not yourself', (select string_agg(name, ',' order by name) from pass_members(null, pg_temp.g('n3'))), (select string_agg(name, ',' order by name) from pass_members(null, pg_temp.g('n3')) where name !~* '^test' and name not like 'Capt%' and name not like 'Chitra%'));
select pg_temp.is('Dhananjay is offered', (exists (select 1 from pass_members(null, pg_temp.g('n3')) where user_id = pg_temp.g('udha')))::text, 'true');
select pg_temp.t('chi', 'passes an NVOCC booking', format('select work_assign(jsonb_build_object(''booking_id'', %L, ''assignee'', %L, ''what'', ''Please enter the gate-in dates''))', pg_temp.g('n1'), pg_temp.g('udha')), '');
select pg_temp.t('chi', 'one booking, not two', format('select work_assign(jsonb_build_object(''booking_id'', %L, ''ff_shipment_id'', %L, ''assignee'', %L, ''what'', ''x y z''))', pg_temp.g('n1'), pg_temp.g('fimp'), pg_temp.g('udha')), 'Choose one booking');
select pg_temp.pg(); select pg_temp.is('one notice', pg_temp.bell('udha', 'work_assigned'), '1');
select pg_temp.is('with a link to the booking', (select link from notifications where user_id = pg_temp.g('udha') and type = 'work_assigned' order by created_at desc limit 1), '/nvocc/' || pg_temp.g('n1'));
select pg_temp.me('dha'); select pg_temp.is('it is on his list', (select ref || ' ' || to_me || ' ' || (booking_id = pg_temp.g('n1')) || ' ' || coalesce(ff_id::text, 'no freight') from rks_my_passes()), 'TN-1 true true no freight');
select work_set_status((select id from rks_my_passes()), 'Done') \gset x_
select pg_temp.pg(); select pg_temp.is('Done tells her', pg_temp.bell('uchi', 'work_done'), '1'); select pg_temp.is('and his notice reads itself', (select count(*) from notifications where user_id = pg_temp.g('udha') and type = 'work_assigned' and read_at is null and created_at >= now())::text, '0');
select pg_temp.sw('pass_to', false); select pg_temp.me('chi'); select pg_temp.is('switched off: nothing on the list', (select count(*) from rks_my_passes())::text, '0'); select pg_temp.pg(); select pg_temp.sw('pass_to', true);
-- the next move: the import at Arrived, all paid by an Admin's pass, line's DO and House BL in: Chitra is rung once
set constraints all immediate;
set local session_replication_role = replica; insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status) values (:K, pg_temp.g('n3'), 'House', 'Original', 'TSTHBL3', 'Issued'); set local session_replication_role = origin;
select pg_temp.is('unpaid: no ring', pg_temp.bell('uchi', 'next_move'), '0');
insert into release_overrides (tenant_id, booking_id, reason, approved_by, what) values (:K, pg_temp.g('n3'), 'a reason of ten', 'Test', 'BL');
select pg_temp.is('the House BL can go: Chitra once', pg_temp.bell('uchi', 'next_move'), '1');
update bls set status = 'Issued', lifecycle = 'Approved' where bl_number = 'TSTHBL3';
select pg_temp.is('the next save does not ring again', pg_temp.bell('uchi', 'next_move'), '1');
select pg_temp.is('nobody else is rung', pg_temp.bell('udha', 'next_move') || pg_temp.bell('usud', 'next_move') || pg_temp.bell('usid', 'next_move'), '000');
-- the real thing: two invoices, the last payment recorded
set local session_replication_role = replica;
insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status) values (:K, pg_temp.g('n5'), 'House', 'Original', 'TSTHBL5', 'Issued'); delete from booking_milestones where booking_id = pg_temp.g('n5');
insert into invoices (id, tenant_id, series, type, doc_kind, status, booking_id, party_name, invoice_date, currency, grand_total, total_inr, made_in_erp, bill_type, erp_ref) values
  ('00000000-0000-4000-8000-0000000d0001', :K, 'T', 'AR', 'Tax Invoice', 'Tax Invoice', pg_temp.g('n5'), 'TEST ONE', current_date, 'INR', 100, 100, true, 'freight', 'T/1'), ('00000000-0000-4000-8000-0000000d0002', :K, 'T', 'AR', 'Tax Invoice', 'Tax Invoice', pg_temp.g('n5'), 'TEST ONE', current_date, 'INR', 50, 50, true, 'local', 'T/2');
insert into invoice_receipts (tenant_id, invoice_id, amount, received_on, currency, mode, reference, proof_path, proof_name) values (:K, '00000000-0000-4000-8000-0000000d0001', 100, current_date, 'INR', 'UPI', 'TESTREF1', 'x/y.pdf', 'y.pdf');
set local session_replication_role = origin;
select pg_temp.is('one invoice still open: no ring', pg_temp.bell('uchi', 'next_move'), '1');
insert into invoice_receipts (tenant_id, invoice_id, amount, received_on, currency, mode, reference, proof_path, proof_name) values (:K, '00000000-0000-4000-8000-0000000d0002', 50, current_date, 'INR', 'UPI', 'TESTREF1', 'x/y.pdf', 'y.pdf');
select pg_temp.is('the last payment recorded: Chitra is rung once', pg_temp.bell('uchi', 'next_move'), '2');
select pg_temp.is('in these words', (select title from notifications where user_id = pg_temp.g('uchi') and type = 'next_move' and link like '%' || pg_temp.g('n5') || '%'), 'Customer has paid in full, the House BL can go: TN-5');
insert into kl_delivery_orders (tenant_id, booking_id, do_no, deliver_to, valid_till, issued_by) values (:K, pg_temp.g('n8'), 'DO/T/8', 'TEST ONE', current_date + 5, 'Test');
select pg_temp.is('our DO is out: Dhananjay once', pg_temp.bell('udha', 'next_move'), '1');
insert into container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (:K, pg_temp.g('n8'), 'port_out', 'TSTU0000008', now());
select pg_temp.is('container out: the empty is due back', pg_temp.bell('udha', 'next_move'), '2');
insert into notifications (tenant_id, user_id, type, title, body, link) values (:K, pg_temp.g('udha'), 'detention_started', '1 container past the free days: TN-8', '', '/nvocc/TN-8?tab=container');
insert into container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (:K, pg_temp.g('n8'), 'empty_return', 'TSTU0000008', now());
select pg_temp.is('empty back: the detention notice reads itself', (select (read_at is not null)::text from notifications where title like '%TN-8' and type = 'detention_started'), 'true');
set constraints all deferred;
select pg_temp.me('sud'); select pg_temp.is('Sudarshan has no container alerts', (rks_hidden_alerts() @> array['kl_box_out', 'kl_free_ending', 'free_days', 'container_check'])::text, 'true'); select pg_temp.is('but his money ones', (rks_hidden_alerts() && array['invoice_unpaid', 'zoho_failed'])::text, 'false');
select pg_temp.me('dha'); select pg_temp.is('Dhananjay has the containers, not the money', (rks_hidden_alerts() @> array['invoice_unpaid'] and not rks_hidden_alerts() && array['kl_box_out', 'free_days'])::text, 'true');
select pg_temp.me('sid'); select pg_temp.is('an Admin sees all that matters', (rks_hidden_alerts())::text, '{step_confirm,eta_changed,lifecycle_stale}');
select pg_temp.pg();

\echo == C6 Change sailing dates

-- C6: one voyage, one freight and two NVOCC bookings
set local session_replication_role = replica;
insert into vessels (id, tenant_id, name) values ('00000000-0000-4000-8000-0000000c6001', :K, 'TEST VESSEL C6');
insert into vessel_voyages (id, tenant_id, vessel_id, voyage, pol_etd, pod_eta) values ('00000000-0000-4000-8000-0000000c6002', :K, '00000000-0000-4000-8000-0000000c6001', '6T', current_date + 5, current_date + 20), ('00000000-0000-4000-8000-0000000c6003', :K, '00000000-0000-4000-8000-0000000c6001', '7T', current_date + 25, current_date + 40);
update bookings set voyage_id = '00000000-0000-4000-8000-0000000c6002', vessel_legs = '[]' where id = pg_temp.g('n1');
update bookings set voyage_id = '00000000-0000-4000-8000-0000000c6002', vessel_legs = '[{"id":"a","voyageId":"00000000-0000-4000-8000-0000000c6002"},{"id":"b","voyageId":"00000000-0000-4000-8000-0000000c6003"}]' where id = pg_temp.g('n2');
update ff_shipments set voyage_id = '00000000-0000-4000-8000-0000000c6002', lc_closed = false, closed_at = null, workflow_status = null where id = pg_temp.g('fimp');
set local session_replication_role = origin;
select pg_temp.me('chi');
select pg_temp.is('the window names the freight and both NVOCC bookings', (select string_agg(coalesce(booking_type, '') , '; ' order by booking_type) from voyage_moves('00000000-0000-4000-8000-0000000c6002') where follows), 'Import; NVOCC Export; NVOCC Export, vessel 1 of 2');
select pg_temp.t('chi', 'no source, nothing saved', $$select change_sailing_dates('00000000-0000-4000-8000-0000000c6002', null, null, current_date + 7, current_date + 22, null, ' ')$$, 'came from');
select pg_temp.is('all three move', change_sailing_dates('00000000-0000-4000-8000-0000000c6002', null, null, current_date + 7, current_date + 22, jsonb_build_object('pol_eta', null, 'pol_etd', current_date + 5, 'pod_eta', current_date + 20), 'Email from the line', 'mail of today')::text, '3');
select pg_temp.t('chi', 'a second person with the old window is refused', $$select change_sailing_dates('00000000-0000-4000-8000-0000000c6002', null, null, current_date + 8, current_date + 23, jsonb_build_object('pol_eta', null, 'pol_etd', current_date + 5, 'pod_eta', current_date + 20), 'Email from the line')$$, 'Someone changed');
select pg_temp.t('chi', 'ETA before ETD is refused', $$select change_sailing_dates('00000000-0000-4000-8000-0000000c6002', null, null, current_date + 30, current_date + 23, null, 'Email from the line')$$, 'before');
select pg_temp.pg();
select pg_temp.is('the NVOCC dates followed', (select kl_local_date(etd)::text from bookings where id = pg_temp.g('n1')), (current_date + 7)::text);
select pg_temp.is('the leg of this voyage only', (select left(vessel_legs -> 0 ->> 'etdOrigin', 10) || ' ' || coalesce(vessel_legs -> 1 ->> 'etdOrigin', '-') from bookings where id = pg_temp.g('n2')), (current_date + 7)::text || ' -');
select pg_temp.is('the freight dates followed', (select rks_ist_date(pol_etd)::text from ff_shipments where id = pg_temp.g('fimp')), (current_date + 7)::text);
select pg_temp.is('the change says who, from where and which bookings', (select source || ' ' || cardinality(ff_ids) || ' ' || cardinality(booking_ids) || ' ' || (changed_by = pg_temp.g('uchi')) from sailing_date_changes where voyage_id = '00000000-0000-4000-8000-0000000c6002'), 'Email from the line 1 2 true');

\echo == C7 History and Activity
select pg_temp.pg();
select pg_temp.me('chi');
select pg_temp.is('no change yet: an empty answer', (select count(*)::text from kl_booking_history(pg_temp.g('n9')) where kind <> 'Container'), '0');
update bookings set eta = now() + interval '33 days' where id = pg_temp.g('n9');
select pg_temp.pg();
update bookings set workflow_status = 'Hold', hold_reason = 'Customer asked', held_at = now() where id = pg_temp.g('n9');
insert into container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (:K, pg_temp.g('n9'), 'vessel_load', 'TSTU0000009', now() - interval '1 day');
insert into kl_booking_slot_costs (tenant_id, booking_id, box_type, boxes, rate) values (:K, pg_temp.g('n9'), '20GP', 1, 76543);
insert into booking_charges (tenant_id, booking_id, charge_name, amount, currency) values (:K, pg_temp.g('n9'), 'Ocean freight', 98765, 'USD');
insert into audit_log (tenant_id, table_name, record_id, action, new_data) values (:K, 'kl_booking_slot_costs', gen_random_uuid(), 'INSERT', jsonb_build_object('booking_id', pg_temp.g('n9'), 'box_type', '20GP', 'rate', 76543, 'currency', 'USD'));
select pg_temp.me('chi');
select pg_temp.is('Chitra reads the ETA, old and new', (select who || ' ' || (before is distinct from after) from kl_booking_history(pg_temp.g('n9')) where what = 'ETA' limit 1) is not null || '', 'true');
select pg_temp.is('the hold with its reason', (select after from kl_booking_history(pg_temp.g('n9')) where what = 'Put on hold'), 'Customer asked');
select pg_temp.is('the container put on', (select what from kl_booking_history(pg_temp.g('n9')) where what like '%put on'), 'TSTU0000009 put on');
select pg_temp.is('its date', (select what from kl_booking_history(pg_temp.g('n9')) where what like '%Loaded'), 'TSTU0000009: Loaded');
select pg_temp.is('no slot cost, sell or their names in the whole answer', (select string_agg(h::text, ' ') ~* '(76543|98765|slot|rate|amount|charge|profit)' from kl_booking_history(pg_temp.g('n9')) h)::text, 'false');
select pg_temp.me('sid');
select pg_temp.is('an Admin sees both', (select string_agg(what || ' ' || after, '; ' order by what) from kl_booking_history(pg_temp.g('n9')) where kind = 'Rates'), 'Charge Ocean freight USD 98765; Slot cost 20GP USD 76543');
select pg_temp.is('Activity names the booking and opens it', (select ref || ' ' || (link = '/nvocc/' || pg_temp.g('n9')) || ' ' || kind from rks_activity(p_auto => true, p_find => 'TN-9') where what = 'Put on hold'), 'TN-9 true Booking');
select pg_temp.is('Activity finds it by container', (select count(*) > 0 from rks_activity(p_auto => true, p_find => 'TSTU0000009'))::text, 'true');
select pg_temp.is('Activity: container dates under Containers', (select count(*) > 0 from rks_activity(p_auto => true, p_find => 'TN-9', p_kind => 'containers'))::text, 'true');
select pg_temp.t('chi', 'Activity is for Admins', 'select count(*) from rks_activity()', 'Only an Admin');
select pg_temp.pg(); delete from access_grants where user_id = pg_temp.g('udha') and key = 'kb.audit.view'; 
select pg_temp.t('dha', 'without the tick the history is refused', format('select count(*) from kl_booking_history(%L)', pg_temp.g('n9')), 'not been given');
select pg_temp.pg(); select pg_temp.sw('nv_history', false); select pg_temp.me('chi'); select pg_temp.is('switched off: nothing', (select count(*)::text from kl_booking_history(pg_temp.g('n9'))), '0'); select pg_temp.pg(); select pg_temp.sw('nv_history', true);

\echo == C8 Removed with a reason
select pg_temp.pg();
set local session_replication_role = replica;
insert into ff_rate_lines (id, tenant_id, ff_shipment_id, item_name, quantity, unit, currency, sell_rate) values ('00000000-0000-4000-8000-0000000c8001', :K, pg_temp.g('fimp'), 'TEST Ocean freight', 2, '20GP', 'USD', 4321);
insert into ff_containers (id, tenant_id, ff_shipment_id, container_no, size_type, discharged_on, seal_no) values ('00000000-0000-4000-8000-0000000c8002', :K, pg_temp.g('fimp'), 'TSTU1111110', '20GP', current_date - 3, 'S1');
insert into ff_container_repairs (tenant_id, ff_shipment_id, container_id, status, damage_cost) values (:K, pg_temp.g('fimp'), '00000000-0000-4000-8000-0000000c8002', 'reported', 50);
insert into ff_container_activity_marks (tenant_id, ff_shipment_id, container_no, step_key, done_on) values (:K, pg_temp.g('fimp'), 'TSTU1111110', 'survey', current_date - 1);
update ff_shipments set number_of_containers = '1' where id = pg_temp.g('fimp');
insert into kl_slot_rates (id, tenant_id, slot_partner, box_type, rate, currency) values ('00000000-0000-4000-8000-0000000c8003', :K, 'TEST SLOT', '20GP', 777, 'USD');
insert into soa_agent_extras (id, tenant_id, agent_id, month, kind, narration, currency, amount) select '00000000-0000-4000-8000-0000000c8004', :K, a.id, date '2031-01-01', 'Extra charge', 'TEST extra', 'USD', 99 from agents a where a.tenant_id = :K limit 1;
insert into soa_agent_extras (id, tenant_id, agent_id, month, kind, narration, currency, amount) select '00000000-0000-4000-8000-0000000c8005', :K, a.id, date '2031-02-01', 'Extra charge', 'TEST extra 2', 'USD', 99 from agents a where a.tenant_id = :K limit 1;
insert into soa_months (tenant_id, agent_id, month, status) select :K, a.id, date '2031-02-01', 'Finalised' from agents a where a.tenant_id = :K limit 1;
create temp table before_c8 as select to_jsonb(c) r from ff_containers c where id = '00000000-0000-4000-8000-0000000c8002' union all select to_jsonb(x) from ff_container_repairs x where container_id = '00000000-0000-4000-8000-0000000c8002' union all select to_jsonb(m) from ff_container_activity_marks m where container_no = 'TSTU1111110';
set local session_replication_role = origin;
select pg_temp.t('sid', 'a direct delete of a container', $$with d as (delete from ff_containers where id = '00000000-0000-4000-8000-0000000c8002' returning 1) select count(*) from d$$, 'removed with a reason');
select pg_temp.t('sid', 'a direct delete of a slot rate', $$with d as (delete from kl_slot_rates where id = '00000000-0000-4000-8000-0000000c8003' returning 1) select count(*) from d$$, 'removed with a reason');
select pg_temp.t('sid', 'a short reason', $$select hide_record('container', '00000000-0000-4000-8000-0000000c8002', 'wrong')$$, 'at least 10');
select pg_temp.t('chi', 'containers are for Admins', $$select hide_record('container', '00000000-0000-4000-8000-0000000c8002', 'entered by mistake')$$, 'permission');
select pg_temp.t('sid', 'a container with its repair and dates', $$select hide_record('container', '00000000-0000-4000-8000-0000000c8002', 'entered by mistake') is not null$$, '');
select pg_temp.pg(); select pg_temp.is('it is gone with all of it', (select count(*)::text from ff_containers where id = '00000000-0000-4000-8000-0000000c8002') || (select count(*) from ff_container_repairs where container_id = '00000000-0000-4000-8000-0000000c8002') || (select count(*) from ff_container_activity_marks where container_no = 'TSTU1111110'), '000');
select pg_temp.me('chi'); select pg_temp.is('staff see it under Removed, without Put back', (select name || ' ' || reason || ' ' || can_put_back from removed_records_list(array['container'], pg_temp.g('fimp'))), 'TSTU1111110 entered by mistake false');
select pg_temp.t('sid', 'put back', format('select put_back_record(id) from removed_records_list(array[''container''], %L)', pg_temp.g('fimp')), '');
select pg_temp.pg(); select pg_temp.is('every field, date and repair is as before', (select count(*)::text from before_c8 b where not exists (select 1 from (select to_jsonb(c) r from ff_containers c union all select to_jsonb(x) from ff_container_repairs x union all select to_jsonb(m) from ff_container_activity_marks m) n where n.r = b.r)), '0');
select pg_temp.t('sid', 'a rate line', $$select hide_record('rate_line', '00000000-0000-4000-8000-0000000c8001', 'the customer declined') is not null$$, '');
select pg_temp.me('sid'); select pg_temp.is('an Admin sees its amount', (select amount from removed_records_list(array['rate_line'], pg_temp.g('fimp'))), 'USD 4321 x 2');
select pg_temp.me('chi'); select pg_temp.is('staff never do', (select (string_agg(l::text, '') ~ '4321')::text from removed_records_list(array['rate_line', 'slot_rate', 'charge', 'soa_extra'], pg_temp.g('fimp')) l), case when exists (select 1 from removed_records_list(array['rate_line'], pg_temp.g('fimp'))) then 'false' end);
select pg_temp.t('chi', 'staff read the table itself', 'select count(*) from removed_records', 'permission denied');
-- a rate line comes back with the buy that hung on it, also when staff put it back (RKS, where Chitra has the rates right)
select pg_temp.t('sid', 'and it comes back', format('select put_back_record(id) from removed_records_list(array[''rate_line''], %L)', pg_temp.g('fimp')), '');
select pg_temp.pg(); select pg_temp.is('with its sell and amount', (select sell_rate::int || ' ' || amount::int from ff_rate_lines where id = '00000000-0000-4000-8000-0000000c8001'), '4321 8642');
set local session_replication_role = replica;
insert into ff_shipments (id, tenant_id, ref, booking_type, mode, customer_name) values ('00000000-0000-4000-8000-0000000c8010', :R, 'TR-RATE', 'Import', 'Sea FCL', 'TEST ONE');
insert into ff_rate_lines (id, tenant_id, ff_shipment_id, item_name, quantity, unit, currency, sell_rate) values ('00000000-0000-4000-8000-0000000c8011', :R, '00000000-0000-4000-8000-0000000c8010', 'TEST Ocean freight', 2, '20GP', 'USD', 4321);
insert into ff_rate_costs (rate_line_id, tenant_id, buy_rate, rebate_rate) values ('00000000-0000-4000-8000-0000000c8011', :R, 3210, 12);
set local session_replication_role = origin;
create or replace function pg_temp.co(who uuid, ten uuid) returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = ten where id = who; perform set_config('app.auth_tenant_c', '', true), set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
select pg_temp.co(pg_temp.g('uchi'), :R);
select pg_temp.is('RKS, Chitra removes a rate line with a buy on it', (hide_record('rate_line', '00000000-0000-4000-8000-0000000c8011', 'typed twice by mistake') is not null)::text, 'true');
select pg_temp.is('she sees neither sell nor buy of it', (select (string_agg(l::text, '') ~ '(4321|3210)')::text from removed_records_list(array['rate_line'], '00000000-0000-4000-8000-0000000c8010') l), 'false');
select put_back_record(id) from removed_records_list(array['rate_line'], '00000000-0000-4000-8000-0000000c8010');
select pg_temp.pg(); select pg_temp.is('put back with its buy and rebate', (select buy_rate::int || ' ' || rebate_rate::int from ff_rate_costs where rate_line_id = '00000000-0000-4000-8000-0000000c8011'), '3210 12');
select set_config('request.jwt.claims', '', true) \gset x_
update profiles set active_tenant_id = :K where id = pg_temp.g('uchi');
select pg_temp.t('sid', 'an SOA extra', $$select hide_record('soa_extra', '00000000-0000-4000-8000-0000000c8004', 'agent did not agree') is not null$$, '');
select pg_temp.t('sid', 'and back', 'select put_back_record(l.id) from (select agent_id from soa_agent_extras where id = ''00000000-0000-4000-8000-0000000c8005'') a cross join lateral removed_records_list(array[''soa_extra''], a.agent_id) l', '');
select pg_temp.pg(); select pg_temp.is('the extra stands again', (select amount::int::text from soa_agent_extras where id = '00000000-0000-4000-8000-0000000c8004'), '99');
select pg_temp.t('sid', 'a line of an approved SOA', $$select hide_record('soa_extra', '00000000-0000-4000-8000-0000000c8005', 'agent did not agree')$$, 'Reopen it');
select pg_temp.t('sid', 'a slot rate', $$select hide_record('slot_rate', '00000000-0000-4000-8000-0000000c8003', 'an old rate of last year') is not null$$, ''); select pg_temp.t('sid', 'and back', $$select put_back_record(id) from removed_records_list(array['slot_rate'])$$, '');
select pg_temp.t('chi', 'staff and slot rates', $$select hide_record('slot_rate', '00000000-0000-4000-8000-0000000c8003', 'an old rate of last year')$$, 'permission');
select pg_temp.t('sid', 'an NVOCC charge line', format($$select hide_record('charge', (select id from booking_charges where booking_id = %L limit 1), 'typed on the wrong booking') is not null$$, pg_temp.g('n9')), '');
select pg_temp.t('sid', 'and back', format('select put_back_record(id) from removed_records_list(array[''charge''], %L)', pg_temp.g('n9')), '');
select pg_temp.pg(); select pg_temp.is('the charge stands again', (select amount::int::text from booking_charges where booking_id = pg_temp.g('n9')), '98765');
select pg_temp.pg(); select pg_temp.sw('hide_records', false); select pg_temp.t('sid', 'switched off: deletes as before', $$with d as (delete from kl_slot_rates where id = '00000000-0000-4000-8000-0000000c8003' returning 1) select count(*) from d$$, ''); select pg_temp.pg(); select pg_temp.sw('hide_records', true);

\echo == C9, C10, C11 two people, job order, hold
select pg_temp.me('chi'); select pg_temp.is('who changed it last, and what', (select (w ->> 'who') is not null and w ->> 'what' <> '' from kl_who_changed(pg_temp.g('n9')) w)::text, 'true');
select pg_temp.pg(); set local session_replication_role = replica;
update ff_shipments set fpod = 'ICD TEST', destination = 'Nhava Sheva' where id = pg_temp.g('fopen'); update ff_shipments set fpod = 'Hazira', destination = 'Nhava Sheva' where id = pg_temp.g('fimp');
set local session_replication_role = origin;
select pg_temp.is('no job order step to an ICD or on to Hazira', (select count(*)::text from ff_steps_raw(pg_temp.g('fopen')) s where s.code = 'imp_job_order') || (select count(*) from ff_steps_raw(pg_temp.g('fimp')) s where s.code = 'imp_job_order'), '00');
update ff_shipments set fpod = 'Nhava Sheva' where id = pg_temp.g('fopen');
select pg_temp.is('ending at the port, to a CFS: it has one', (select count(*)::text from ff_steps_raw(pg_temp.g('fopen')) s where s.code = 'imp_job_order'), '1');
select pg_temp.sw('booking_small', false); select pg_temp.is('switched off: as before', (select count(*)::text from ff_steps_raw(pg_temp.g('fimp')) s where s.code = 'imp_job_order'), '1'); select pg_temp.sw('booking_small', true);
set local session_replication_role = replica;
update booking_containers set picked_at = null, released_at = null where booking_id = pg_temp.g('n0');
insert into cro_documents (id, tenant_id, booking_id, status, cro_no, qty, valid_until) values ('00000000-0000-4000-8000-0000000cb001', :K, pg_temp.g('n0'), 'Issued', 'CRO/T/1', 1, current_date + 3);
insert into bls (id, tenant_id, booking_id, role, bl_type, bl_number, status) values ('00000000-0000-4000-8000-0000000cb002', :K, pg_temp.g('n0'), 'House', 'Original', 'TSTHBL0D', 'Draft'), ('00000000-0000-4000-8000-0000000cb003', :K, pg_temp.g('n0'), 'House', 'Original', 'TSTHBL0I', 'Issued');
insert into approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload) values (:K, 'bl_draft_to_real', '00000000-0000-4000-8000-0000000cb002', 'TN-0', 'TEST', 'Somebody', 'Pending', '{}');
set local session_replication_role = origin;
select pg_temp.me('chi');
select pg_temp.is('Chitra holds it as cancelled by the customer, yes to all three', (select kl_hold_booking(pg_temp.g('n0'), 'Cancelled by customer', 'order lost', true, true, true))::text, '{"bl": 1, "cro": 1, "boxes": 1, "cro_used": 0, "bl_issued": 1, "boxes_out": 0}');
select pg_temp.t('chi', 'takes it off hold', format('select nvocc_resume(%L)', pg_temp.g('n0')), 'Only an Admin');
select pg_temp.t('chi', 'changes the reason first', format('with u as (update bookings set hold_reason = ''Customer asked'' where id = %L returning 1) select count(*) from u', pg_temp.g('n0')), 'Only an Admin');
select pg_temp.t('chi', 'asks an Admin instead', format('select nvocc_request_resume(%L, null)', pg_temp.g('n0')), '');
select pg_temp.pg();
select pg_temp.is('the container is free, the CRO void, the draft cancelled, the issued one untouched', (select (released_at is not null)::text from booking_containers where booking_id = pg_temp.g('n0')) || (select (voided_at is not null)::text from cro_documents where id = '00000000-0000-4000-8000-0000000cb001') || (select string_agg(status, ' ' order by bl_number) from bls where booking_id = pg_temp.g('n0')), 'truetrueCancelled Issued');
select pg_temp.is('no Admin is asked to approve the cancelled draft any more', (select status || ': ' || reject_reason from approvals where entity_id = '00000000-0000-4000-8000-0000000cb002'), 'Rejected: Not needed: the customer cancelled the booking.');
select pg_temp.is('and the container counts nowhere on this booking any more', (select count(*)::text from _kl_boxes(:K, array[pg_temp.g('n0')])), '0');
select pg_temp.me('chi'); select pg_temp.is('the history says it in plain words', (select after from kl_booking_history(pg_temp.g('n0')) where what like '%taken off'), 'before it was picked up'); select pg_temp.pg();
select pg_temp.is('it still waits on hold', (select workflow_status from bookings where id = pg_temp.g('n0')), 'Hold');
select pg_temp.t('sid', 'an Admin takes it off hold', format('select nvocc_resume(%L)', pg_temp.g('n0')), '');
select pg_temp.me('chi'); select pg_temp.t('chi', 'another reason: held and resumed as before', format('select kl_hold_booking(%L, ''Payment pending'')', pg_temp.g('n1')), ''); select pg_temp.t('chi', 'and resumed', format('select nvocc_resume(%L)', pg_temp.g('n1')), '');
select pg_temp.pg();

rollback;
