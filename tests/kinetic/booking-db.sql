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

rollback;
