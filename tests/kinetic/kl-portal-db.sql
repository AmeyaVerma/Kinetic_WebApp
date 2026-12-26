-- The Kinetic customer portal on NVOCC bookings (SQL 3820 to 3824) as the real roles, on a LOCAL copy. Run by kl-portal-db.sh. Made-up people and bookings; rolled back.
\set QUIET 1
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
begin;
create temp table t (k text primary key, id uuid);
grant all on t to public;
create function pg_temp.g(p text) returns uuid language sql as $$ select id from t where k = p $$;
create function pg_temp.pg() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true), set_config('request.headers', '', true), set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true); end $$;
create function pg_temp.me(p text) returns void language plpgsql as $$ begin perform pg_temp.pg();
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.g(p), 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
-- want: '' = must work, else part of the refusal
create function pg_temp.t(who text, what text, q text, want text default '') returns text language plpgsql as $$ declare e text; r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then e := sqlerrm; end;
  perform pg_temp.pg();
  if want = '' then return case when e is null then 'PASS ' else 'FAIL ' end || who || ': ' || what || coalesce(' [' || e || ']', ''); end if;
  return case when position(lower(want) in lower(e)) > 0 then 'PASS ' else 'FAIL ' end || who || ' refused: ' || what || ' [' || coalesce(e, 'NOT REFUSED -> ' || coalesce(r, '')) || ']'; end $$;
create function pg_temp.v(who text, what text, q text, want text) returns text language plpgsql as $$ declare r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then r := 'ERROR ' || sqlerrm; end;
  perform pg_temp.pg();
  return case when r is not distinct from want then 'PASS ' else 'FAIL ' end || who || ': ' || what || case when r is distinct from want then ' [' || coalesce(r, 'nothing') || ', wanted ' || coalesce(want, 'nothing') || ']' else '' end; end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ insert into t values (p, gen_random_uuid()) returning id $$;

-- ---------- people
insert into t select 'K', id from tenants where company_kind = 'kinetic' union all select 'R', id from tenants where company_kind = 'rks';
select pg_temp.id(x) from unnest(array['admin', 'docs', 'desk', 'other', 'aadm', 'aview', 'aacc', 'badm', 'agt', 'radm', 'A', 'B', 'S', 'RP', 'AG']) x \g /dev/null
set session_replication_role = replica;
insert into auth.users (id, email) select id, k || '@example.test' from t where k in ('admin', 'docs', 'desk', 'other', 'aadm', 'aview', 'aacc', 'badm', 'agt', 'radm');
insert into profiles (id, name, email, role, status, tenant_id, active_tenant_id) select u.id, 'Person ' || u.k, u.k || '@example.test',
  case when u.k = 'admin' then 'admin' when u.k in ('docs', 'desk', 'other') then 'ops' when u.k = 'agt' then 'agent' else 'customer' end, 'Active', case when u.k = 'radm' then pg_temp.g('R') else pg_temp.g('K') end, case when u.k in ('admin', 'docs', 'desk', 'other') then pg_temp.g('K') end
  from t u where u.k in ('admin', 'docs', 'desk', 'other', 'aadm', 'aview', 'aacc', 'badm', 'agt', 'radm');
insert into memberships (user_id, tenant_id, role) select id, pg_temp.g('K'), case k when 'admin' then 'admin' else 'ops' end from t where k in ('admin', 'docs', 'desk', 'other');
insert into access_grants (tenant_id, user_id, key) select pg_temp.g('K'), pg_temp.g(w), k from (values ('docs', 'kb.documents.view'), ('docs', 'kb.documents.use'), ('docs', 'kbookings.nvocc_list.view'), ('docs', 'kb.shipment.view'),
  ('desk', 'kb.documents.view'), ('desk', 'kb.documents.use'), ('desk', 'kl.bl_manifest.view'), ('desk', 'kl.do_desk.use'), ('desk', 'kbookings.nvocc_list.view'), ('other', 'kl.portal_requests.view'), ('other', 'kl.portal_requests.use'), ('other', 'appr.type.portal_do_request.view'), ('other', 'appr.type.portal_do_request.use')) x(w, k);
insert into parties (id, tenant_id, code, legal_name, display_name, status) values (pg_temp.g('A'), pg_temp.g('K'), 'TPA', 'Alpha Test Co', 'Alpha Test Co', 'Active'), (pg_temp.g('B'), pg_temp.g('K'), 'TPB', 'Beta Test Co', 'Beta Test Co', 'Active'),
  (pg_temp.g('RP'), pg_temp.g('R'), 'TPR', 'Gamma Test Co', 'Gamma Test Co', 'Active');
insert into agents (id, tenant_id, name, status) values (pg_temp.g('AG'), pg_temp.g('K'), 'Secret Agent Co', 'Active');
insert into portal_accounts (user_id, tenant_id, kind, party_id, agent_id, portal_role) values (pg_temp.g('aadm'), pg_temp.g('K'), 'customer', pg_temp.g('A'), null, 'Admin'), (pg_temp.g('aview'), pg_temp.g('K'), 'customer', pg_temp.g('A'), null, 'Viewer'),
  (pg_temp.g('aacc'), pg_temp.g('K'), 'customer', pg_temp.g('A'), null, 'Accounts'), (pg_temp.g('badm'), pg_temp.g('K'), 'customer', pg_temp.g('B'), null, 'Admin'), (pg_temp.g('agt'), pg_temp.g('K'), 'agent', null, pg_temp.g('AG'), 'Admin'),
  (pg_temp.g('radm'), pg_temp.g('R'), 'customer', pg_temp.g('RP'), null, 'Admin');
update tenants set portal_since = current_date - 30 where id = pg_temp.g('K');

-- ---------- bookings
select pg_temp.id(x) from unnest(array['imp', 'exp', 'oldc', 'oldo', 'canc', 'held', 'shp', 'bimp', 'tst', 'void', 'early', 'l_imp', 'l_exp', 'l_bimp', 'c_imp', 'c_exp', 'c_held', 'ff', 'ffb', 'nopty', 'l_nopty']) x \g /dev/null
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, freight_terms, workflow_status, booking_party_id, booking_party_name, container_type, container_qty, booking_date, mbl_no, pod_agent_id, shipping_line, vessel_name, voyage_no, etd, eta, shipper, consignee, notify_party, cargo_description, created_at, hold_reason, is_test, cancelled, voided, void_reason)
select pg_temp.g(k), pg_temp.g('K'), 'ZT-' || upper(k), 'nvocc', d, case d when 'Import' then 'SOHAR' else 'MUNDRA' end, case d when 'Import' then 'NHAVA SHEVA' else 'JEBEL ALI' end, 'Collect', w, pg_temp.g(p)::text, 'Alpha Test Co', '20GP', 1, current_date - 10,
       'MBLSECRET' || k, pg_temp.g('AG'), 'Test Line', 'TEST SHIP', '001E', now() - interval '9 days', now() - interval '3 days', 'Alpha Shipper', 'Alpha Consignee', 'Notify Co', 'COTTON YARN', now() - ago * interval '1 day', h, k = 'tst', k = 'canc', k = 'void', case when k = 'void' then 'made by mistake' end
  from (values ('imp', 'Import', 'Booked', 'A', 10, null), ('exp', 'Export', 'Booked', 'A', 9, null), ('oldc', 'Import', 'Booked', 'A', 90, null), ('oldo', 'Export', 'Booked', 'A', 80, null), ('canc', 'Export', 'Cancelled', 'A', 5, null),
    ('held', 'Export', 'Hold', 'A', 4, 'Payment pending: they owe 5000 on the other file'), ('shp', 'Export', 'Booked', 'B', 3, null), ('bimp', 'Import', 'Booked', 'B', 2, null), ('tst', 'Export', 'Booked', 'A', 2, null), ('void', 'Export', 'Booked', 'A', 2, null), ('early', 'Import', 'Booked', 'A', 20, null)) x(k, d, w, p, ago, h);
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, workflow_status, container_type, container_qty, freight_terms) values (pg_temp.g('nopty'), pg_temp.g('K'), 'ZT-NOPTY', 'nvocc', 'Import', 'SOHAR', 'NHAVA SHEVA', 'Booked', '20GP', 1, 'Collect');
insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (pg_temp.g('K'), pg_temp.g('oldc'), 'lc_close', now());
insert into containers (id, tenant_id, container_no, size, container_type) values (pg_temp.g('c_imp'), pg_temp.g('K'), 'TESU1000001', '20', '20GP'), (pg_temp.g('c_exp'), pg_temp.g('K'), 'TESU1000002', '20', '20GP'), (pg_temp.g('c_held'), pg_temp.g('K'), 'TESU1000003', '20', '20GP');
insert into booking_containers (tenant_id, booking_id, container_id, size_group, seal_no, vgm_kg, vgm_by) values (pg_temp.g('K'), pg_temp.g('imp'), pg_temp.g('c_imp'), '20GP', 'SEAL01', 9000, 'x'), (pg_temp.g('K'), pg_temp.g('exp'), pg_temp.g('c_exp'), '20GP', 'SEAL02', 9000, 'x'), (pg_temp.g('K'), pg_temp.g('held'), pg_temp.g('c_held'), '20GP', null, null, null);
update bookings b set container_details = jsonb_build_array(jsonb_build_object('containerNo', c.container_no, 'containerType', '20GP', 'sealNo', x.seal_no, 'grossWeight', '9000')), container_nos = array[c.container_no], shipped_on_board = current_date - 9, gross_weight_kg = 9000, packages = 10
  from booking_containers x join containers c on c.id = x.container_id where x.booking_id = b.id and b.id in (pg_temp.g('imp'), pg_temp.g('exp'));
insert into booking_vgm (tenant_id, booking_id, container_no, weight_kg, method, declared_by) select pg_temp.g('K'), x.booking_id, c.container_no, 9000, 'Method 1 (weighed)', 'test' from booking_containers x join containers c on c.id = x.container_id where x.booking_id in (pg_temp.g('imp'), pg_temp.g('exp'));
insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) values (pg_temp.g('K'), pg_temp.g('c_imp'), 'load', now() - interval '9 days', pg_temp.g('imp'), 'staff'), (pg_temp.g('K'), pg_temp.g('c_imp'), 'discharge', now() - interval '3 days', pg_temp.g('imp'), 'staff');
insert into bls (id, tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number, mbl_number, carrier_booking_no) values (pg_temp.g('l_imp'), pg_temp.g('K'), pg_temp.g('imp'), 'House', 'Surrender', 'Draft', 'Draft', 'KLZT0000001', 'MBLSECRETX', 'CARRIERSECRET'),
  (pg_temp.g('l_exp'), pg_temp.g('K'), pg_temp.g('exp'), 'House', 'Original', 'Draft', 'Draft', 'KLZT0000002', null, null), (pg_temp.g('l_bimp'), pg_temp.g('K'), pg_temp.g('bimp'), 'House', 'Original', 'Draft', 'Draft', 'KLZT0000003', null, null), (pg_temp.g('l_nopty'), pg_temp.g('K'), pg_temp.g('nopty'), 'House', 'Original', 'Draft', 'Draft', 'KLZT0000004', null, null);
insert into ff_shipments (id, tenant_id, ref, booking_type, mode, booking_party_id, customer_id, customer_name, hbl_freight_terms, shipper, consignee, commodity, workflow_status) values (pg_temp.g('ff'), pg_temp.g('K'), 'ZTF-1', 'Import', 'Sea FCL', pg_temp.g('A'), pg_temp.g('A')::text, 'Alpha Test Co', 'Collect', 'Old shipper', 'Old consignee', 'YARN', 'Booked'),
  (pg_temp.g('ffb'), pg_temp.g('K'), 'ZTF-2', 'Import', 'Sea FCL', pg_temp.g('B'), pg_temp.g('B')::text, 'Beta Test Co', 'Collect', 'x', 'y', 'YARN', 'Booked');
insert into release_overrides (tenant_id, booking_id, reason, approved_by, what) select pg_temp.g('K'), pg_temp.g(b), 'made up: local and freight are fine here', 'test', w from (values ('imp', 'BL'), ('imp', 'DO'), ('exp', 'BL')) x(b, w); -- a blanket pass, as before 3521
insert into kl_do_checks (booking_id, tenant_id, line_do_received_at) values (pg_temp.g('imp'), pg_temp.g('K'), now());
set session_replication_role = origin;
create function pg_temp.up(p_doc text, p_booking text, p_bucket text default 'ff-doc-files') returns text language plpgsql as $$ declare p text; begin
  perform pg_temp.id(p_doc); p := pg_temp.g('K') || '/portal-docs/' || pg_temp.g(p_booking) || '/' || pg_temp.g(p_doc) || '.pdf'; insert into storage.objects (bucket_id, name) values (p_bucket, p); return p; end $$;
create function pg_temp.send(p_doc text, p_booking text, p_slot text, p_bl text default null) returns text language sql as $$ select format('select kl_portal_doc_send(%L, %L, %L, %L, %L, %L)', pg_temp.g(p_doc), pg_temp.g(p_booking), p_slot, pg_temp.g(p_bl), p_slot || '.pdf',
  pg_temp.g('K') || '/portal-docs/' || pg_temp.g(p_booking) || '/' || pg_temp.g(p_doc) || '.pdf') $$;
create function pg_temp.bells(p text, p_like text) returns text language sql as $$ select count(*)::text from notifications n where n.user_id = pg_temp.g(p) and n.title like p_like $$;
\set answer 'select rks_portal_decide_hbl_draft(%L, %L, %L)'

\echo == who sees which booking
select pg_temp.v('aadm', 'the list: since the start, older open ones, not closed, void, test or as shipper only', $q$select string_agg(ref, ' ' order by ref) from rks_portal_shipments() where kind = 'nvocc'$q$, 'ZT-CANC ZT-EARLY ZT-EXP ZT-HELD ZT-IMP ZT-OLDO');
select pg_temp.v('aview', 'a view-only login sees the same', $q$select count(*) from rks_portal_shipments() where kind = 'nvocc'$q$, '6');
select pg_temp.v('badm', 'another customer sees only their own', $q$select string_agg(ref, ' ' order by ref) from rks_portal_shipments()$q$, 'ZT-BIMP ZT-SHP ZTF-2');
select pg_temp.v('aadm', 'freight and NVOCC in one list', $q$select string_agg(distinct kind, ' ' order by kind) from rks_portal_shipments()$q$, 'ff nvocc');
select pg_temp.v('radm', 'an RKS customer gets nothing of Kinetic', $q$select count(*) from rks_portal_shipments()$q$, '0');
select pg_temp.v('agt', 'an agent gets no customer list', $q$select count(*) from rks_portal_shipments()$q$, '0');
select pg_temp.v('docs', 'staff get no customer list', $q$select count(*) from rks_portal_shipments()$q$, '0');
select pg_temp.v('aadm', 'an older closed one opens by its number', $q$select rks_portal_shipment('ZT-OLDC') ->> 'status_text'$q$, 'Closed');
select pg_temp.v(w, r || ' does not open', format('select rks_portal_shipment(%L)::text', r), null) from (values ('aadm', 'ZT-BIMP'), ('aadm', 'ZT-SHP'), ('aadm', 'ZT-TST'), ('aadm', 'ZT-VOID'), ('badm', 'ZT-IMP'), ('radm', 'ZT-IMP'), ('agt', 'ZT-IMP')) x(w, r);
select pg_temp.v('aadm', 'hold: our words only', $q$select concat_ws('|', status_text, on_hold, hold_line) from rks_portal_shipments() where ref = 'ZT-HELD'$q$, 'Hold|t|Payment is pending');
select pg_temp.v('aadm', 'cancelled says so', $q$select status_text from rks_portal_shipments() where ref = 'ZT-CANC'$q$, 'Cancelled');
select pg_temp.v('aadm', 'the booking: line, seal, vessel', $q$select concat_ws('|', j ->> 'line_name', j -> 'containers' -> 0 ->> 'seal_no', j ->> 'vessel_name', j ->> 'voyage_no', j ->> 'hbl_no', j ->> 'kind', j ->> 'mode') from (select rks_portal_shipment('ZT-IMP') j) x$q$, 'Test Line|SEAL01|TEST SHIP|001E|KLZT0000001|nvocc|NVOCC');
\echo == never told: MBL, agent, the line's number, rates, the hold text
create function pg_temp.all_told() returns text language sql as $$ select concat_ws(' ', (select jsonb_agg(to_jsonb(x)) from rks_portal_shipments() x), (select jsonb_agg(rks_portal_shipment(r)) from unnest(array['ZT-IMP', 'ZT-EXP', 'ZT-HELD', 'ZT-OLDC', 'ZT-OLDO', 'ZT-CANC']) r), (select jsonb_agg(to_jsonb(x)) from rks_portal_detention() x),
  rks_portal_sheet(), (select jsonb_agg(to_jsonb(x)) from rks_portal_hbl_drafts() x), (select jsonb_agg(to_jsonb(x)) from rks_portal_documents() x)) $$;
select pg_temp.v('aadm', 'nothing secret in any answer', $q$select pg_temp.all_told() ~* '(MBLSECRET|CARRIERSECRET|Secret Agent|they owe|5000|"[a-z_]*(rate|mbl|cost|tariff)[a-z_]*")'$q$, 'false');
select pg_temp.v('aadm', 'every amount is empty', $q$select count(*) from rks_portal_detention() where amount is not null or currency is not null$q$, '0');
select pg_temp.v('aadm', 'no table is open to read', $q$select (select count(*) from bookings) + (select count(*) from bls) + (select count(*) from kl_delivery_orders) + (select count(*) from booking_containers) + (select count(*) from dnd_tariffs) + (select count(*) from dnd_tariff_slabs) + (select count(*) from dnd_billing) + (select count(*) from invoices)$q$, '0');
select pg_temp.t('aadm', 'the record of what was sent', 'select count(*) from kl_portal_docs', 'permission denied');
select pg_temp.t('aadm', f, 'select ' || f, 'permission denied') from unnest(array['_kl_portal_rows()', '_kl_portal_booking(''ZT-IMP'')', '_kl_portal_boxes()', '_kl_portal_sheet()', 'kl_customer_my_bookings()', 'kl_customer_booking(null)', 'kl_customer_invoices(null)', 'kl_customer_box_clock(null)']) f;
select pg_temp.t('aadm', 'staff call: ' || f, 'select ' || f, w) from (values ('kl_portal_docs_staff(null)', 'Not allowed'), ('kl_portal_doc_hide(null)', 'do not have access'), ('kl_bl_draft_mail_tick(null, true)', 'do not have access'), ('kl_paper_accept(null)', 'do not have access'), ('staff_doc_asks()', 'Not allowed')) x(f, w);

\echo == free days
select pg_temp.v('aadm', 'free days nobody checked are not told', $q$select concat_ws('|', free_days, free_ends_on, days_left, over_days, risk) from rks_portal_detention() where container_no = 'TESU1000001'$q$, 'No free days set');
select set_config('app.kl_free_days', '1', true) \g /dev/null
update bookings set free_days = '{"20 dry": {"label": "20'' dry", "o_": 1, "t": {"d": 7, "s": "typed"}, "p": {"d": 7, "s": "typed"}}}' where id in (pg_temp.g('imp'), pg_temp.g('exp'));
select pg_temp.v('aadm', 'checked free days, and when they end', $q$select concat_ws('|', free_days, free_ends_on - discharged_on, days_left, over_days, risk) from rks_portal_detention() where container_no = 'TESU1000001'$q$, '7|6|3|0|Ends within 3 days');
select pg_temp.v('aadm', 'the booking says the same', $q$select concat_ws('|', j ->> 'free_days', (j ->> 'free_until')::date - current_date) from (select rks_portal_shipment('ZT-IMP') j) x$q$, '7|3');
select pg_temp.v('badm', 'another customer sees no box of A', $q$select count(*) from rks_portal_detention()$q$, '0');

\echo == the customer sheet
select pg_temp.v('aadm', 'open bookings only, by country', $q$select string_agg((r ->> 'ref') || ':' || (r ->> 'country'), ' ' order by r ->> 'ref') from jsonb_array_elements(rks_portal_sheet()) r where r ->> 'ref' like 'ZT-%'$q$, 'ZT-EARLY:OMAN ZT-EXP:UNITED ARAB EMIRATES (THE) ZT-HELD:UNITED ARAB EMIRATES (THE) ZT-IMP:OMAN ZT-OLDO:UNITED ARAB EMIRATES (THE)');
select pg_temp.v('aadm', 'dates of the box and the sailing', $q$select concat_ws('|', r -> 'ticks' -> 0 ->> 'code', current_date - (r -> 'boxes' -> 0 ->> 'discharged_on')::date, r ->> 'party', r ->> 'booking_no') from jsonb_array_elements(rks_portal_sheet()) r where r ->> 'ref' = 'ZT-IMP'$q$, 'imp_on_board|3|Alpha Shipper|ZT-IMP');
select set_config('app.kl_free_days', '', true) \g /dev/null
savepoint s; set local session_replication_role = replica; insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) values (pg_temp.g('K'), pg_temp.g('c_imp'), 'gate_out_port', now() - interval '2 days', pg_temp.g('imp'), 'staff'), (pg_temp.g('K'), pg_temp.g('c_imp'), 'gate_in_depot', now() - interval '1 day', pg_temp.g('imp'), 'staff');
set local session_replication_role = origin; select pg_temp.v('aadm', 'every empty back: off the sheet', $q$select count(*) from jsonb_array_elements(rks_portal_sheet()) r where r ->> 'ref' = 'ZT-IMP'$q$, '0'); rollback to s;

\echo == the House BL waits for the customer
select pg_temp.t('docs', 'send for approval before the customer', format('select kl_bl_send_for_approval(%L)', pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.t('admin', 'an Admin issues before the customer', format($q$update bls set status = 'Issued' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.t('admin', 'a type without signature too', format($q$update bls set status = 'Issued', bl_type = 'Draft' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.up(d, b) from (values ('d1', 'exp'), ('d2', 'exp'), ('d3', 'exp'), ('d4', 'exp'), ('h1', 'exp'), ('h2', 'exp'), ('can', 'imp'), ('can2', 'exp'), ('do1', 'imp'), ('do2', 'imp'), ('di', 'imp'), ('db', 'bimp'), ('dn', 'nopty'), ('cn', 'nopty')) x(d, b) \g /dev/null
select pg_temp.t('other', 'no Documents tick', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp'), 'do not have access to documents');
select pg_temp.t('aadm', 'a customer sends itself a draft', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp'), 'do not have access to documents');
select pg_temp.t('docs', 'a file that is not there', replace(pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp'), '.pdf'')', '.pdg'')'), 'did not finish uploading');
select pg_temp.t('docs', 'the BL of another booking', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_imp'), 'does not exist');
select pg_temp.t('docs', 'BL copy before issue', pg_temp.send('h1', 'exp', 'HBL', 'l_exp'), 'not issued yet');
select pg_temp.t('docs', 'an Admin paper that is not for customers', pg_temp.send('d1', 'exp', 'MBL', 'l_exp'), 'does not go to the customer');
select pg_temp.t('docs', 'sends the draft', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp'));
select pg_temp.t('docs', 'the same file twice', pg_temp.send('d1', 'exp', 'HBL_DRAFT', 'l_exp'), 'sent already');
select pg_temp.v('pg', 'the customer is told once', $q$select pg_temp.bells('aadm', 'BL draft for ZT-EXP') || pg_temp.bells('aview', 'BL draft for ZT-EXP') || pg_temp.bells('badm', '%')$q$, '110');
select pg_temp.v('aview', 'every login may open and answer', $q$select concat_ws('|', booking_ref, version, status, can_open, can_answer, can_correct) from rks_portal_hbl_drafts() where booking_ref = 'ZT-EXP'$q$, 'ZT-EXP|1|Waiting|t|t|f');
select pg_temp.v('aadm', 'the file opens', format('select storage_path like %L from rks_portal_hbl_draft_file(%L)', '%/portal-docs/%', pg_temp.g('d1')), 'true');
select pg_temp.v('badm', 'not for another customer', format('select count(*) from rks_portal_hbl_draft_file(%L)', pg_temp.g('d1')), '0');
select pg_temp.v('aadm', 'a draft is not in the documents list', 'select count(*) from rks_portal_documents()', '0');
select pg_temp.v('aadm', 'the list says a draft waits', $q$select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZT-EXP'$q$, 'true');
select pg_temp.t('badm', 'another customer answers', format(:'answer', pg_temp.g('d1'), true, null), 'not found');
select pg_temp.t('radm', 'an RKS customer answers', format(:'answer', pg_temp.g('d1'), true, null), 'not found');
select pg_temp.t('agt', 'an agent answers', format(:'answer', pg_temp.g('d1'), true, null), 'Only the customer');
select pg_temp.t('aview', 'a correction of three letters', format(:'answer', pg_temp.g('d1'), false, 'bad'), 'Type what needs correcting');
select pg_temp.t('aview', 'a view-only login approves (rule 15)', format(:'answer', pg_temp.g('d1'), true, null));
select pg_temp.v('pg', 'it counts at once', format($q$select lifecycle || '|' || (select status || decided_via from kl_portal_docs where id = %L) from bls where id = %L$q$, pg_temp.g('d1'), pg_temp.g('l_exp')), 'Approved|ApprovedPortal');
select pg_temp.v('pg', 'documentation and Admins hear of it, others not', $q$select pg_temp.bells('admin', 'BL draft approved%') || pg_temp.bells('docs', 'BL draft approved%') || pg_temp.bells('other', 'BL draft approved%')$q$, '110');
select pg_temp.v('pg', 'it is in the activity', $q$select action from portal_activity where user_id = pg_temp.g('aview') order by at desc limit 1$q$, 'Approved BL draft');
select pg_temp.t('aadm', 'approve twice', format(:'answer', pg_temp.g('d1'), true, null), 'already been answered');
select pg_temp.t('docs', 'issues without the Admin', format($q$update bls set status = 'Issued' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')), 'an Admin approves it');
\echo == what undoes the customer''s yes, and what does not
savepoint s; update bookings set shipped_on_board = current_date - 8, etd = now() - interval '8 days', free_days_dest = 9 where id = pg_temp.g('exp');
select pg_temp.v('pg', 'dates and free days do not', format('select _kl_bl_customer_ok(%L)', pg_temp.g('l_exp')), null);
update bookings set cargo_description = 'SILK' where id = pg_temp.g('exp');
select pg_temp.v('pg', 'other cargo does', format('select _kl_bl_customer_ok(%L)', pg_temp.g('l_exp')), 'The BL was changed after the customer approved it. Send a new draft.');
select pg_temp.v('docs', 'staff see it is changed', format($q$select stale from kl_portal_docs_staff(%L) where status = 'Approved'$q$, pg_temp.g('exp')), 'true');
select pg_temp.t('docs', 'send for approval', format('select kl_bl_send_for_approval(%L)', pg_temp.g('l_exp')), 'changed after the customer approved');
select pg_temp.t('docs', 'the customer confirms the change on mail', format('select kl_bl_draft_mail_tick(%L, true)', pg_temp.g('d1')));
select pg_temp.v('pg', 'then it is fine again', format('select _kl_bl_customer_ok(%L)', pg_temp.g('l_exp')), null); rollback to s;
update bls set current_fields = '{"bl_edits": {"shippedOnBoard": "2026-12-20"}}' where id = pg_temp.g('l_exp'); select pg_temp.v('pg', 'the on board date typed on the BL does not', format('select _kl_bl_customer_ok(%L)', pg_temp.g('l_exp')), null);
select pg_temp.t('docs', 'sends for the Admin''s approval', format('select kl_bl_send_for_approval(%L)', pg_temp.g('l_exp')));
\echo == the booking page asks for the next step by the customer's answer (3820)
create function pg_temp.dr(p text, p_bl text default 'l_exp') returns text language sql as $$ select h -> 'draft' ->> 'is' from jsonb_array_elements(public.kl_booking_glance(pg_temp.g(p)) -> 'hbl') h $$;
savepoint s; select pg_temp.v('docs', 'approved, no step ticked by hand', $q$select concat_ws('|', pg_temp.dr('exp'), kl_booking_glance(pg_temp.g('exp')) ->> 'hbl_ok')$q$, 'ok'); select pg_temp.v('docs', 'no draft sent', $q$select pg_temp.dr('imp')$q$, 'none');
select pg_temp.t('aadm', 'asks for a correction', format(:'answer', pg_temp.g('d1'), false, 'Consignee name is wrong')); select pg_temp.v('docs', 'then to be corrected', $q$select pg_temp.dr('exp')$q$, 'correction');
select pg_temp.t('docs', 'a new draft', pg_temp.send('d2', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.v('docs', 'then it waits for the customer', $q$select pg_temp.dr('exp')$q$, 'sent');
update bookings set cargo_description = 'SILK' where id = pg_temp.g('exp'); select pg_temp.v('docs', 'changed after it was sent', $q$select pg_temp.dr('exp')$q$, 'changed'); rollback to s;
\echo == another booking party on the booking: the new customer sees nothing of the first, and has to approve themselves
savepoint s; select pg_temp.v('pg', 'the Admin was asked', $q$select count(*) from approvals where entity_type = 'bl_draft_to_real' and entity_id = pg_temp.g('l_exp')::text and status = 'Pending'$q$, '1');
update bookings set booking_party_id = pg_temp.g('B')::text where id = pg_temp.g('exp');
select pg_temp.v('badm', 'no draft, no file, no waiting mark', format('select concat_ws(''|'', (select count(*) from rks_portal_hbl_drafts() where booking_ref = ''ZT-EXP''), (select count(*) from rks_portal_hbl_draft_file(%L)), (select hbl_draft_waiting from rks_portal_shipments() where ref = ''ZT-EXP''))', pg_temp.g('d1')), '0|0|f');
select pg_temp.v('pg', 'the yes of the first does not count, nor the question to the Admin', $q$select (_kl_bl_customer_ok(pg_temp.g('l_exp')) is not null)::text || '|' || (select count(*) from approvals where entity_type = 'bl_draft_to_real' and entity_id = pg_temp.g('l_exp')::text and status = 'Pending')$q$, 'true|0');
select pg_temp.t('docs', 'sends for approval', format('select kl_bl_send_for_approval(%L)', pg_temp.g('l_exp')), 'has not approved the draft yet'); select pg_temp.t('docs', 'sends it to the new one', pg_temp.send('d2', 'exp', 'HBL_DRAFT', 'l_exp'));
select pg_temp.v('badm', 'who sees only that one', $q$select string_agg(id::text, ',') = pg_temp.g('d2')::text from rks_portal_hbl_drafts() where booking_ref = 'ZT-EXP'$q$, 'true'); rollback to s;
savepoint s; select pg_temp.t('docs', 'a booking without a linked customer: a draft', pg_temp.send('dn', 'nopty', 'HBL_DRAFT', 'l_nopty')); select pg_temp.t('docs', 'confirmed on mail', format('select kl_bl_draft_mail_tick(%L, true)', pg_temp.g('dn')));
update bookings set booking_party_id = pg_temp.g('A')::text where id = pg_temp.g('nopty'); select pg_temp.v('pg', 'linking the customer later keeps the mail tick', $q$select _kl_bl_customer_ok(pg_temp.g('l_nopty'))$q$, null); rollback to s;
\echo == a correction cancels both approvals
\echo == the BL approvals screen, our signature by itself, and the customer first
savepoint s; update approvals set status = 'Rejected', reject_reason = 'made up' where entity_type = 'bl_draft_to_real' and entity_id = pg_temp.g('l_exp')::text and status = 'Pending';
-- everything here is one moment of the clock: an earlier request is moved an hour back before the next
create function pg_temp.earlier() returns void language sql as $$ update approvals set requested_at = requested_at - interval '1 hour' where entity_type = 'bl_draft_to_real' and entity_id = pg_temp.g('l_exp')::text $$; select pg_temp.earlier() \g /dev/null
create function pg_temp.sg(p_bl text) returns text language sql as $$ select f.state from public._kl_bl_sign_facts(pg_temp.g(p_bl)) f $$;
create function pg_temp.scr(p_bl text) returns text language sql as $$ select x ->> 'status' from jsonb_array_elements(public.kl_bl_approval_list()) x where x ->> 'bl_id' = pg_temp.g(p_bl)::text and (x ->> 'latest')::boolean $$;
\set yes 'update approvals set status = ''Approved'' where entity_type = ''bl_draft_to_real'' and entity_id = %L and status = ''Pending'' returning ''ok'''
select pg_temp.t('docs', 'the import BL without the customer, from the screen', format('select kl_bl_send(%L, null, ''{}'')', pg_temp.g('l_imp')), 'has not approved the draft yet');
select pg_temp.t('docs', 'sends the BL from the maker', format('select kl_bl_send(%L, null, ''{}'')', pg_temp.g('l_exp'))); select pg_temp.v('admin', 'it waits on the screen', $q$select pg_temp.scr('l_exp') || kl_bl_approval_count()$q$, 'Waiting1');
savepoint s3; select pg_temp.v('admin', 'the row says when the customer has not approved', $q$select x -> 'customer' from jsonb_array_elements(public.kl_bl_approval_list()) x where x ->> 'bl_id' = pg_temp.g('l_exp')::text and (x ->> 'latest')::boolean$q$, 'null'); set local session_replication_role = replica; update kl_portal_docs set status = 'Waiting' where id = pg_temp.g('d1'); set local session_replication_role = origin;
select pg_temp.v('admin', 'and then it does', $q$select x ->> 'customer' from jsonb_array_elements(public.kl_bl_approval_list()) x where x ->> 'bl_id' = pg_temp.g('l_exp')::text and (x ->> 'latest')::boolean$q$, 'The customer has not approved the draft yet. Send it, or tick Customer confirmed on mail.'); rollback to s3;
select pg_temp.t('admin', 'approves it on the screen', format(:'yes', pg_temp.g('l_exp')));
insert into t select 'so', id from kl_bl_signoffs where bl_id = pg_temp.g('l_exp');
select pg_temp.t('admin', 'signing starts', format('select kl_bl_sign_start(%L)', pg_temp.g('l_exp')));
select pg_temp.v('pg', 'the server keeps the signed file', format('select _kl_bl_sign_keep(%L, %L, %L, %L)', pg_temp.g('l_exp'), pg_temp.g('so'), pg_temp.g('admin'), jsonb_build_object('path', pg_temp.g('K') || '/' || pg_temp.g('l_exp') || '/a.pdf', 'sha256', repeat('a', 64), 'plain', repeat('b', 64), 'front_sheets', 1,
  'scan_path', pg_temp.g('K') || '/' || pg_temp.g('l_exp') || '/s.pdf', 'scan_sha256', repeat('c', 64), 'scan_plain', repeat('d', 64))), 'kept'); select pg_temp.v('pg', 'our signature is on', $q$select pg_temp.sg('l_exp')$q$, 'on');
savepoint s2; select pg_temp.t('aadm', 'asks for a correction', format(:'answer', pg_temp.g('d1'), false, 'Consignee name is wrong'));
select pg_temp.v('pg', 'the signature is off with the approval', $q$select pg_temp.sg('l_exp')$q$, 'none'); select pg_temp.v('admin', 'the screen no longer says Approved', $q$select pg_temp.scr('l_exp')$q$, 'Changed');
select pg_temp.t('admin', 'signs it again', format('select kl_bl_sign_start(%L)', pg_temp.g('l_exp')), 'not approved as it stands'); select pg_temp.t('admin', 'issues it', format($q$update bls set status = 'Issued' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.t('docs', 'the signed copy', format('select kl_bl_signed_take(%L)', pg_temp.g('l_exp')), 'no signed copy'); select pg_temp.t('docs', 'asks the Admin again', format('select kl_bl_send(%L, null, ''{}'')', pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.up('sg1', 'exp') \g /dev/null
select pg_temp.t('docs', 'sends a new draft, same text', pg_temp.send('sg1', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.v('pg', 'nothing comes back by that', $q$select pg_temp.sg('l_exp')$q$, 'none');
select pg_temp.t('aadm', 'approves it', format(:'answer', pg_temp.g('sg1'), true, null)); select pg_temp.v('pg', 'the Admin has to approve again', $q$select pg_temp.sg('l_exp')$q$, 'none');
select pg_temp.earlier() \g /dev/null
select pg_temp.t('docs', 'sends it to the Admin', format('select kl_bl_send(%L, null, ''{}'')', pg_temp.g('l_exp'))); 
savepoint s3; select pg_temp.t('aadm', 'corrects while it waits on the screen', format(:'answer', pg_temp.g('sg1'), false, 'Consignee name is wrong')); select pg_temp.v('admin', 'who sent it back', $q$select x ->> 'status' || (x #>> '{people,0,name}') from jsonb_array_elements(kl_bl_approval_list()) x where x ->> 'bl_id' = pg_temp.g('l_exp')::text and (x ->> 'latest')::boolean$q$, 'RejectedCustomer'); rollback to s3;
select pg_temp.t('admin', 'approves', format(:'yes', pg_temp.g('l_exp'))); rollback to s2;
savepoint s2; select pg_temp.up('sg2', 'exp') \g /dev/null
select pg_temp.t('docs', 'sends another draft after the Admin', pg_temp.send('sg2', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.v('pg', 'the customer comes first again', $q$select pg_temp.sg('l_exp')$q$, 'none'); rollback to s2;
savepoint s2; select pg_temp.t('docs', 'takes the approved draft back', format('select kl_portal_doc_hide(%L)', pg_temp.g('d1'))); select pg_temp.v('pg', 'the Admin''s approval ends too', $q$select pg_temp.sg('l_exp')$q$, 'none'); rollback to s2;
savepoint s2; set local session_replication_role = replica; update kl_portal_docs set withdrawn_at = now() where id = pg_temp.g('d1'); delete from kl_bl_signoffs where bl_id = pg_temp.g('l_exp'); set local session_replication_role = origin;
insert into approvals (tenant_id, entity_type, entity_id, booking_id, summary, requested_by, status, payload) values (pg_temp.g('K'), 'bl_draft_to_real', pg_temp.g('l_exp')::text, pg_temp.g('exp'), 'x', 'x', 'Pending', jsonb_build_object('stamp', (select _kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields) from bls l where l.id = pg_temp.g('l_exp'))));
select pg_temp.t('admin', 'approves a request that got there without the customer (one or many at once)', format(:'yes', pg_temp.g('l_exp')), 'has not approved the draft yet'); rollback to s2;
select pg_temp.t('admin', 'issues the signed one', format($q$update bls set status = 'Issued', issued_at = now() where id = %L returning 'ok'$q$, pg_temp.g('l_exp'))); select pg_temp.v('pg', 'it stays signed', $q$select pg_temp.sg('l_exp')$q$, 'on');
select pg_temp.t('aadm', 'a correction now', format(:'answer', pg_temp.g('d1'), false, 'Consignee name is wrong'), 'The BL is issued'); rollback to s;
savepoint s;
select pg_temp.t('admin', 'approves the final BL', format($q$update approvals set status = 'Approved' where entity_type = 'bl_draft_to_real' and entity_id = %L and status = 'Pending' returning 'ok'$q$, pg_temp.g('l_exp')));
select pg_temp.v('aacc', 'may still correct', $q$select can_answer || '|' || can_correct from rks_portal_hbl_drafts() where booking_ref = 'ZT-EXP'$q$, 'false|true');
select pg_temp.t('aacc', 'asks for a correction after both approvals', format(:'answer', pg_temp.g('d1'), false, 'Consignee name is wrong'));
select pg_temp.v('pg', 'both are gone', format($q$select lifecycle || '|' || (select count(*) from kl_bl_signoffs where bl_id = %L) from bls where id = %L$q$, pg_temp.g('l_exp'), pg_temp.g('l_exp')), 'Draft|0');
select pg_temp.t('admin', 'issues after the correction', format($q$update bls set status = 'Issued' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.t('docs', 'ticks mail after a correction', format('select kl_bl_draft_mail_tick(%L, true)', pg_temp.g('d1')), 'asked for a correction'); rollback to s;
select pg_temp.t('aadm', 'corrects while the Admin has it', format(:'answer', pg_temp.g('d1'), false, 'Consignee name is wrong'));
select pg_temp.v('pg', 'the waiting request is closed, with the reason', format($q$select status || '|' || reject_reason from approvals where entity_type = 'bl_draft_to_real' and entity_id = %L$q$, pg_temp.g('l_exp')), 'Rejected|The customer asked for a correction.');
select pg_temp.v('pg', 'staff read what is wrong', $q$select body like '%Consignee name is wrong%' from notifications where user_id = pg_temp.g('docs') and title like 'BL correction%'$q$, 'true');
select pg_temp.t('docs', 'sends draft 2', pg_temp.send('d2', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.t('docs', 'sends draft 3', pg_temp.send('d3', 'exp', 'HBL_DRAFT', 'l_exp'));
select pg_temp.v('aadm', 'the newest only is open for an answer', $q$select string_agg(version || status || can_answer::int, ' ' order by version) from rks_portal_hbl_drafts() where booking_ref = 'ZT-EXP'$q$, '1Correction0 3Waiting1');
select pg_temp.t('aadm', 'answers a taken back draft', format(:'answer', pg_temp.g('d2'), true, null), 'newer draft');
select pg_temp.t('docs', 'ticks Customer confirmed on mail', format('select kl_bl_draft_mail_tick(%L, true)', pg_temp.g('d3')));
select pg_temp.v('docs', 'who ticked it is kept', format($q$select concat_ws('|', status, decided_via, decided_by_name, recorded_by_name) from kl_portal_docs_staff(%L) where version = 3$q$, pg_temp.g('exp')), 'Approved|Mail|Alpha Test Co|Person docs');
select pg_temp.t('docs', 'takes the tick off', format('select kl_bl_draft_mail_tick(%L, false)', pg_temp.g('d3'))); select pg_temp.t('docs', 'takes it off twice', format('select kl_bl_draft_mail_tick(%L, false)', pg_temp.g('d3')), 'no mail tick');
select pg_temp.t('aadm', 'approves draft 3', format(:'answer', pg_temp.g('d3'), true, null)); select pg_temp.t('docs', 'takes off the customer''s own answer', format('select kl_bl_draft_mail_tick(%L, false)', pg_temp.g('d3')), 'no mail tick');
select pg_temp.t('admin', 'approves by issuing', format($q$update bls set status = 'Issued', issued_at = now() where id = %L returning 'ok'$q$, pg_temp.g('l_exp')));
select pg_temp.t('aadm', 'a correction after issue', format(:'answer', pg_temp.g('d3'), false, 'Consignee name is wrong'), 'The BL is issued');
select pg_temp.v('aadm', 'and no button for it', $q$select can_correct from rks_portal_hbl_drafts() where version = 3$q$, 'false');
select pg_temp.t('docs', 'a draft after issue', pg_temp.send('d4', 'exp', 'HBL_DRAFT', 'l_exp'), 'already issued');
select pg_temp.t('admin', 'releases the issued BL: no new question', format($q$update bls set status = 'Released' where id = %L returning 'ok'$q$, pg_temp.g('l_exp')));
\echo == an old approval never comes back to life
savepoint s; set local session_replication_role = replica; update bls set status = 'Draft', lifecycle = 'Draft' where id = pg_temp.g('l_exp'); update kl_portal_docs set withdrawn_at = now() where bl_id = pg_temp.g('l_exp') and withdrawn_at is null; set local session_replication_role = origin;
select pg_temp.up(d, 'exp') from unnest(array['e1', 'e2', 'e3']) d \g /dev/null
select pg_temp.t('docs', 'sends e1', pg_temp.send('e1', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.t('aadm', 'approves it', format(:'answer', pg_temp.g('e1'), true, null));
select pg_temp.t('docs', 'sends e2 with the same text', pg_temp.send('e2', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.t('aadm', 'corrects e2', format(:'answer', pg_temp.g('e2'), false, 'Consignee name is wrong'));
select pg_temp.t('docs', 'takes the corrected draft back', format('select kl_portal_doc_hide(%L)', pg_temp.g('e2')), 'Send a new draft'); select pg_temp.t('docs', 'send for approval', format('select kl_bl_send_for_approval(%L)', pg_temp.g('l_exp')), 'has not approved the draft yet');
select pg_temp.t('docs', 'sends e3', pg_temp.send('e3', 'exp', 'HBL_DRAFT', 'l_exp')); select pg_temp.t('docs', 'and takes it back', format('select kl_portal_doc_hide(%L)', pg_temp.g('e3')));
select pg_temp.v('pg', 'the first approval does not count again', format('select _kl_bl_customer_ok(%L)', pg_temp.g('l_exp')), 'The customer has not approved the draft yet. Send it, or tick Customer confirmed on mail.'); rollback to s;
\echo == two House BLs on one booking: the first being issued does not close the second
savepoint s; select pg_temp.id('l_two') \g /dev/null
set local session_replication_role = replica; insert into bls (id, tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number) values (pg_temp.g('l_two'), pg_temp.g('K'), pg_temp.g('exp'), 'House', 'Original', 'Draft', 'Draft', 'KLZT0000005'); set local session_replication_role = origin;
select pg_temp.up('dtwo', 'exp') \g /dev/null
select pg_temp.t('docs', 'the draft of the second', pg_temp.send('dtwo', 'exp', 'HBL_DRAFT', 'l_two'));
select pg_temp.v('aadm', 'has its button', format('select can_answer from rks_portal_hbl_drafts() where id = %L', pg_temp.g('dtwo')), 'true');
select pg_temp.t('aadm', 'approves it', format(:'answer', pg_temp.g('dtwo'), true, null)); select pg_temp.t('aadm', 'the issued one stays shut', format(:'answer', pg_temp.g('d3'), false, 'Consignee name is wrong'), 'The BL is issued');
set local session_replication_role = replica; update bls set status = 'Cancelled' where id = pg_temp.g('l_two'); set local session_replication_role = origin;
select pg_temp.t('aadm', 'a cancelled one', format(:'answer', pg_temp.g('dtwo'), false, 'Consignee name is wrong'), 'BL is cancelled'); rollback to s;
\echo == a hazardous cargo question never stops the customer
savepoint s; select pg_temp.t('docs', 'draft for the import', pg_temp.send('di', 'imp', 'HBL_DRAFT', 'l_imp'));
create or replace function public.kl_haz_problem(p_booking uuid) returns text language sql stable as $$ select 'internal words about the cargo' $$;
select pg_temp.t('aadm', 'approves', format(:'answer', pg_temp.g('di'), true, null)); select pg_temp.v('pg', 'the answer is kept', format('select status from kl_portal_docs where id = %L', pg_temp.g('di')), 'Approved'); rollback to s;
\echo == a booking without a linked customer
select pg_temp.t('docs', 'arrival notice', pg_temp.send('cn', 'nopty', 'CAN'), 'Choose the booking party first');
select pg_temp.t('docs', 'a draft can be recorded, so the mail tick works', pg_temp.send('dn', 'nopty', 'HBL_DRAFT', 'l_nopty')); select pg_temp.t('docs', 'the tick', format('select kl_bl_draft_mail_tick(%L, true)', pg_temp.g('dn')));

\echo == documents only on Send to customer
insert into booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_at) values (pg_temp.g('K'), pg_temp.g('imp'), 'HBL', 'uploaded', pg_temp.g('imp') || '/x.pdf', now());
select pg_temp.v('pg', 'an upload tells nobody at the customer', $q$select pg_temp.bells('aadm', 'HBL for ZT-IMP')$q$, '0'); select pg_temp.v('aadm', 'and is not listed', 'select count(*) from portal_my_documents()', '0');
-- agents: the rule of the ERP (_kl_portal_doc_ok) stands beside ours
select pg_temp.v('pg', 'a BL that is not released: the agent hears nothing', $q$select pg_temp.bells('agt', 'HBL for ZT-IMP')$q$, '0'); select pg_temp.v('agt', 'and does not see it', 'select count(*) from portal_my_documents()', '0');
insert into t select 'bd_hbl', id from booking_documents where booking_id = pg_temp.g('imp') and doc_type = 'HBL';
select pg_temp.v('agt', 'nor open it', format('select count(*) from portal_booking_document_file(%L)', pg_temp.g('bd_hbl')), '0');
savepoint s; set local session_replication_role = replica; update bls set status = 'Released' where id = pg_temp.g('l_imp');
insert into booking_documents (id, tenant_id, booking_id, doc_type, status, storage_path, uploaded_at, from_customer, removed_at) select pg_temp.id(k), pg_temp.g('K'), pg_temp.g('imp'), dt, 'uploaded', pg_temp.g('imp') || '/' || k, now(), c, case when r then now() end
  from (values ('bd_cust', 'BL', true, false), ('bd_can', 'Arrival Notice', false, false), ('bd_custcan', 'Arrival Notice', true, false), ('bd_inv', 'Vendor Invoice', false, false), ('bd_mbl', 'MBL', false, false), ('bd_do', 'DO', false, false), ('bd_gone', 'BL', false, true)) x(k, dt, c, r); set local session_replication_role = origin;
select pg_temp.v('agt', 'released: the BL and the arrival notice, not the rest', $q$select string_agg(doc_type, ',' order by doc_type) from portal_my_documents()$q$, 'Arrival Notice,HBL');
select pg_temp.v('agt', w || ': file', format('select count(*) from portal_booking_document_file(%L)', pg_temp.g(k)), n) from (values ('the BL', 'bd_hbl', '1'), ('the arrival notice', 'bd_can', '1'), ('a BL paper that came from the customer', 'bd_cust', '0'), ('an arrival notice from the customer', 'bd_custcan', '0'),
  ('a paper _kl_portal_doc_ok refuses', 'bd_inv', '0'), ('the MBL', 'bd_mbl', '0'), ('a DO that is not issued', 'bd_do', '0'), ('a removed file', 'bd_gone', '0')) x(w, k, n);
select pg_temp.v('aadm', 'the customer opens none of them there', format('select count(*) from portal_booking_document_file(%L)', pg_temp.g(k)), '0') from unnest(array['bd_hbl', 'bd_can', 'bd_mbl']) k; rollback to s;
select pg_temp.t('docs', 'arrival notice', pg_temp.send('can', 'imp', 'CAN')); select pg_temp.t('docs', 'arrival notice of an export', pg_temp.send('can2', 'exp', 'CAN'), 'import bookings');
select pg_temp.t('docs', 'BL copy', pg_temp.send('h1', 'exp', 'HBL', 'l_exp')); select pg_temp.t('docs', 'BL copy again', pg_temp.send('h2', 'exp', 'HBL', 'l_exp'));
select pg_temp.v('aadm', 'the customer has the newest of each', $q$select string_agg(booking_ref || slot || version, ' ' order by booking_ref) from rks_portal_documents() where booking_ref like 'ZT-%'$q$, 'ZT-EXPHBL2 ZT-IMPCAN1');
select pg_temp.v('aadm', 'the booking lists them too', $q$select rks_portal_shipment('ZT-IMP') -> 'documents' -> 0 ->> 'slot'$q$, 'CAN');
select pg_temp.v('badm', 'another customer opens none', format('select count(*) from rks_portal_document_file(%L)', pg_temp.g('can')), '0'); select pg_temp.v('aadm', 'they do', format('select count(*) from rks_portal_document_file(%L)', pg_temp.g('can')), '1');
select pg_temp.t('docs', 'takes it back', format('select kl_portal_doc_hide(%L)', pg_temp.g('can'))); select pg_temp.v('aadm', 'gone', format('select count(*) from rks_portal_document_file(%L)', pg_temp.g('can')), '0');

\echo == a cancelled BL shows nowhere, an amended one not as the present one
savepoint s; select pg_temp.up(d, b) from (values ('h3', 'exp'), ('h4', 'exp'), ('h5', 'exp')) x(d, b) \g /dev/null
select pg_temp.t(w, 'cancels the released BL', format($q$update bls set status = 'Cancelled' where id = %L returning 'ok'$q$, pg_temp.g('l_exp'))) from unnest(array['docs']) w;
select pg_temp.v('aadm', 'no copy, no draft, no number, no waiting mark', $q$select concat_ws('|', (select count(*) from rks_portal_documents() where booking_ref = 'ZT-EXP'), (select count(*) from rks_portal_hbl_drafts() where booking_ref = 'ZT-EXP'), jsonb_array_length(j -> 'documents'), coalesce(j ->> 'hbl_no', 'none'), j ->> 'hbl_draft_waiting') from (select rks_portal_shipment('ZT-EXP') j) x$q$, '0|0|0|none|false');
select pg_temp.v('aadm', 'nor by the address of the file', format('select (select count(*) from rks_portal_document_file(%L)) + (select count(*) from rks_portal_document_file(%L)) + (select count(*) from rks_portal_hbl_draft_file(%L)) + (select count(*) from rks_portal_hbl_draft_file(%L))', pg_temp.g('h2'), pg_temp.g('d3'), pg_temp.g('d3'), pg_temp.g('d1')), '0');
select pg_temp.v('docs', 'staff still see what was sent, and who cancelled', format($q$select count(*) || max(withdrawn_by_name) from (select k.withdrawn_at, x.withdrawn_by_name from kl_portal_docs_staff(%L) k, (select 'Person docs' withdrawn_by_name) x where slot = 'HBL' and k.withdrawn_at is not null) y$q$, pg_temp.g('exp')), '2Person docs');
select pg_temp.t('docs', 'sends it again', pg_temp.send('h3', 'exp', 'HBL', 'l_exp'), 'not issued yet'); rollback to s;
savepoint s; select pg_temp.up(d, b) from (values ('h3', 'exp'), ('h4', 'exp')) x(d, b) \g /dev/null
select pg_temp.t('admin', 'amends the released BL', format($q$select request_bl_amendment(%L, 'freight is prepaid', null, 'Prepaid')$q$, pg_temp.g('l_exp')));
select pg_temp.v('aadm', 'the old copy is gone', format($q$select (select count(*) from rks_portal_documents() where booking_ref = 'ZT-EXP') + (select count(*) from rks_portal_document_file(%L))$q$, pg_temp.g('h2')), '0');
select pg_temp.t('docs', 'sends a copy before the re-issue', pg_temp.send('h3', 'exp', 'HBL', 'l_exp'), 'being amended');
set local session_replication_role = replica; insert into document_versions (tenant_id, booking_id, doc_type, version, snapshot) values (pg_temp.g('K'), pg_temp.g('exp'), 'bl', 2, '{}'); set local session_replication_role = origin;
select pg_temp.t('admin', 're-issues it', format('select record_bl_reissue(%L, 2)', (select id from bl_amendments where bl_id = pg_temp.g('l_exp')))); select pg_temp.t('docs', 'sends the new copy', pg_temp.send('h3', 'exp', 'HBL', 'l_exp'));
select pg_temp.v('aadm', 'only the new one is there', $q$select string_agg(slot || version, ',') from rks_portal_documents() where booking_ref = 'ZT-EXP'$q$, 'HBL3'); rollback to s;
savepoint s; select pg_temp.t('docs', 'a draft for customer B', pg_temp.send('db', 'bimp', 'HBL_DRAFT', 'l_bimp')); select pg_temp.v('badm', 'waits for them', 'select count(*) from rks_portal_hbl_drafts() where can_answer', '1');
select pg_temp.t('admin', 'the customer cancels: hold with the draft BL taken away', format($q$select kl_hold_booking(%L, 'Cancelled by customer', null, false, false, true)$q$, pg_temp.g('bimp')));
select pg_temp.v('badm', 'the draft is gone with it', format($q$select concat_ws('|', (select count(*) from rks_portal_hbl_drafts()), (select count(*) from rks_portal_hbl_draft_file(%L)), (select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZT-BIMP'))$q$, pg_temp.g('db')), '0|0|f');
select pg_temp.t('badm', 'answers it all the same', format(:'answer', pg_temp.g('db'), true, null), 'cancelled'); rollback to s;

\echo == no statement of account on the portal, for any role; staff as before
savepoint s; set local session_replication_role = replica;
insert into invoices (id, tenant_id, booking_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, invoice_no, made_in_erp, total_inr, grand_total, published_to_portal, locked_at) select pg_temp.id('i_st' || c), pg_temp.g(c), null, 'KLTX', 'AR', 'Tax Invoice', 'Sent', pg_temp.g(p), 'x', 'INR', current_date - 5, 'ZST/' || c, true, 700, 700, true, now() from (values ('K', 'A'), ('R', 'RP')) x(c, p); set local session_replication_role = origin;
select pg_temp.v(w, 'statement', format($q$select (select count(*) from account_statement(%L)) || coalesce(rks_portal_statement(current_date - 90, current_date)::text, 'none')$q$, pg_temp.g(p)), '0none') from (values ('aadm', 'A'), ('aacc', 'A'), ('aview', 'A'), ('radm', 'RP'), ('badm', 'A'), ('agt', 'A')) x(w, p);
select pg_temp.v('admin', 'an Admin of ours reads it', format('select count(*) from account_statement(%L)', pg_temp.g('A')), '1');
-- the one place to change if the owner decides otherwise: then the ERP decides again (its 3735 hides it from RKS customers too, so for RKS both change)
create or replace function public._portal_no_statement(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select false $$;
select pg_temp.v(w, 'if the rule is taken back', format('select count(*) from account_statement(%L)', pg_temp.g(p)), n) from (values ('aadm', 'A', '1'), ('aacc', 'A', '1'), ('aview', 'A', '0'), ('radm', 'RP', '0')) x(w, p, n); rollback to s;

\echo == Request DO
select pg_temp.v('aadm', 'may be asked on the import, not the export', $q$select concat_ws('|', rks_portal_shipment('ZT-IMP') ->> 'can_request_do', rks_portal_shipment('ZT-EXP') ->> 'can_request_do', rks_portal_shipment('ZT-OLDC') ->> 'can_request_do', rks_portal_shipment('ZTF-1') ->> 'can_request_do')$q$, 'true|false|false|true');
select pg_temp.t('aview', 'a view-only login', $q$select kl_portal_request_do('ZT-IMP')$q$, 'cannot send requests'); select pg_temp.v('aview', 'has no button', $q$select rks_portal_shipment('ZT-IMP') ->> 'can_request_do'$q$, 'false');
select pg_temp.t('badm', 'another customer', $q$select kl_portal_request_do('ZT-IMP')$q$, 'not found'); select pg_temp.t('aadm', 'an export', $q$select kl_portal_request_do('ZT-EXP')$q$, 'import shipments'); select pg_temp.t('aadm', 'a closed one', $q$select kl_portal_request_do('ZT-OLDC')$q$, 'closed');
select pg_temp.t('radm', 'an RKS customer', $q$select kl_portal_request_do('ZT-IMP')$q$, 'Portal logins only'); select pg_temp.t('docs', 'staff', $q$select kl_portal_request_do('ZT-IMP')$q$, 'Portal logins only');
select pg_temp.t('aadm', 'asks', $q$select kl_portal_request_do('ZT-IMP')$q$); select pg_temp.t('aadm', 'asks twice', $q$select kl_portal_request_do('ZT-IMP')$q$, 'asked for this DO already');
select pg_temp.v('pg', 'the DO desk and Admins hear of it', $q$select pg_temp.bells('desk', 'DO wanted for ZT-IMP') || (pg_temp.bells('admin', 'Approval waiting')::int > 0)::text || pg_temp.bells('docs', 'DO wanted%')$q$, '1true0');
insert into t select 'req', id from approvals where entity_type = 'portal_do_request' and booking_id = pg_temp.g('imp');
select pg_temp.t('other', 'marks it seen', format('select kl_decide_portal_request(%L, true)', pg_temp.g('req')));
select pg_temp.v('pg', 'no DO comes of that, and no word to the customer', $q$select (select count(*) from kl_delivery_orders where booking_id = pg_temp.g('imp')) || pg_temp.bells('aadm', 'Do Request%')$q$, '00');
select pg_temp.v('desk', 'the DO desk still sees it asked, without the Approvals tick', 'select count(*) from kl_do_asked()', '1'); select pg_temp.t(w, 'the list of the DO desk', 'select count(*) from kl_do_asked()', 'Not allowed') from unnest(array['docs', 'aadm', 'agt']) w;
select pg_temp.v('aadm', 'it still says asked', $q$select concat_ws('|', j ->> 'can_request_do', j ->> 'do_requested') from (select rks_portal_shipment('ZT-IMP') j) x$q$, 'false|true');
select pg_temp.t('aadm', 'asks on freight', $q$select kl_portal_request_do('ZTF-1')$q$); select pg_temp.t('aadm', 'asks twice on freight', $q$select kl_portal_request_do('ZTF-1')$q$, 'asked for this DO already');
select pg_temp.v('pg', 'as a request on that shipment', $q$select count(*) from portal_threads where ff_shipment_id = pg_temp.g('ff') and topic = 'Delivery order wanted for ZTF-1'$q$, '1');

\echo == old detention holds the next DO
set session_replication_role = replica;
select pg_temp.id(x) from unnest(array['i_old', 'i_new', 'i_imp', 'i_other', 'i_ff']) x \g /dev/null
insert into invoices (id, tenant_id, booking_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, invoice_no, made_in_erp, total_inr, grand_total, created_at)
select pg_temp.g(k), pg_temp.g('K'), pg_temp.g(b), 'KLTX', 'AR', dk, 'Draft', pg_temp.g(p), 'x', 'INR', current_date - 20, 'ZDET/' || k, erp, 700, 700, now() - ago * interval '1 day' from (values ('i_old', 'early', 'Tax Invoice', 'A', true, 20), ('i_new', 'early', 'Debit Note', 'A', true, 0), ('i_imp', 'early', 'Tax Invoice', 'A', false, 200), ('i_other', 'bimp', 'Tax Invoice', 'B', true, 20)) x(k, b, dk, p, erp, ago);
insert into invoice_lines (tenant_id, invoice_id, line_no, particulars, line_total) select pg_temp.g('K'), pg_temp.g(k), n, s, a from (values ('i_old', 1, 'Detention Charges', 900), ('i_old', 2, '50% Waiver on Detention Charges', -200), ('i_new', 1, 'Demurrage', 700), ('i_imp', 1, 'Detention Charges', 700), ('i_other', 1, 'Detention Charges', 700)) x(k, n, s, a);
update bls set status = 'Issued', issued_at = now() where id = pg_temp.g('l_imp');
set session_replication_role = origin;
select pg_temp.v('desk', 'one line: ours, theirs, made before today', format($q$select string_agg(split_part(r ->> 'key', ':', 1) || '|' || (r ->> 'pass_do') || '|' || (r ->> 'detail'), ';') from jsonb_array_elements(kl_release_state(%L) -> 'rows') r where r ->> 'key' like 'olddet%%'$q$, pg_temp.g('imp')), 'olddet|false|Detention invoice ZDET/i_old on an earlier booking is not paid.');
select pg_temp.t('desk', 'issues the DO, old blanket pass or not', format('select kl_issue_do(%L, %L, current_date + 7)', pg_temp.g('imp'), 'Alpha'), 'ZDET/i_old on an earlier booking');
select pg_temp.t('desk', 'sends the DO', pg_temp.send('do1', 'imp', 'DO'), 'ZDET/i_old on an earlier booking');
select pg_temp.v('pg', 'the House BL is not held by it', format('select kl_bl_release_problem(%L)', pg_temp.g('imp')), (select kl_bl_release_problem(pg_temp.g('imp'))));
select pg_temp.v('pg', 'our words to a customer say no number', format('select _kl_do_problem_portal(%L)', pg_temp.g('imp')), 'Payment is pending on an earlier invoice.');
select pg_temp.v('pg', 'its own booking is not "an earlier one"', format($q$select count(*) from _kl_old_detention(%L, %L, %L, null)$q$, pg_temp.g('K'), pg_temp.g('A'), pg_temp.g('early')), '0');
savepoint s; update invoices set paid_at = now(), paid_approved_by = 'x', status = 'Paid' where id = pg_temp.g('i_old'); select pg_temp.t('desk', 'paid: the DO goes', format('select kl_issue_do(%L, %L, current_date + 7)', pg_temp.g('imp'), 'Alpha')); rollback to s;
select pg_temp.t('desk', 'staff pass it', format('select kl_release_pass(%L, %L, ''DO'')', pg_temp.g('imp'), 'they pay every Friday'), 'Only an Admin'); select pg_temp.t('admin', 'without a reason', format('select kl_release_pass(%L, %L, ''DO'')', pg_temp.g('imp'), 'ok'), '10 letters');
select pg_temp.t('admin', 'an Admin allows it with a reason', format('select kl_release_pass(%L, %L, ''DO'')', pg_temp.g('imp'), 'they pay every Friday')); select pg_temp.t('desk', 'issues the DO', format('select kl_issue_do(%L, %L, current_date + 7)', pg_temp.g('imp'), 'Alpha'));
savepoint s; update invoices set created_at = now() - interval '1 day' where id = pg_temp.g('i_new'); select pg_temp.t('desk', 'a newer one is asked for again, a debit note too', pg_temp.send('do1', 'imp', 'DO'), 'ZDET/i_new'); rollback to s;
select pg_temp.t('docs', 'no DO desk tick', pg_temp.send('do1', 'imp', 'DO'), 'DO desk'); select pg_temp.v('aadm', 'an issued DO is not on the portal by itself', $q$select concat_ws('|', rks_portal_shipment('ZT-IMP') ->> 'do_issued', (select count(*) from rks_portal_documents() where slot = 'DO'))$q$, 'false|0');
insert into approvals (tenant_id, entity_type, entity_id, booking_id, summary, requested_by, status, payload) values (pg_temp.g('K'), 'portal_do_request', pg_temp.g('imp')::text, pg_temp.g('imp'), 'x', 'x', 'Pending', jsonb_build_object('portal_kind', 'customer', 'party_id', pg_temp.g('A')));
select pg_temp.t('desk', 'sends the DO', pg_temp.send('do1', 'imp', 'DO')); select pg_temp.v('pg', 'the open request is closed', $q$select count(*) from approvals where entity_type = 'portal_do_request' and booking_id = pg_temp.g('imp') and status = 'Pending'$q$, '0');
select pg_temp.v('pg', 'one notice', $q$select pg_temp.bells('aadm', 'Delivery order for ZT-IMP') || pg_temp.bells('aadm', 'Do Request%')$q$, '10'); select pg_temp.v('aadm', 'and it is there', $q$select concat_ws('|', j ->> 'do_issued', j ->> 'can_request_do', j ->> 'do_requested') from (select rks_portal_shipment('ZT-IMP') j) x$q$, 'true|false|false');
select pg_temp.v('desk', 'and not on the desk list any more', 'select count(*) from kl_do_asked()', '0');
savepoint s; select pg_temp.t('admin', 'cancels the DO', format('select kl_void_do(%L, %L)', (select id from kl_delivery_orders where booking_id = pg_temp.g('imp') and voided_at is null), 'wrong terminal'));
select pg_temp.v('aadm', 'it is off the portal at once, and can be asked for again', format($q$select concat_ws('|', j ->> 'do_issued', j ->> 'can_request_do', (select count(*) from rks_portal_document_file(%L))) from (select rks_portal_shipment('ZT-IMP') j) x$q$, pg_temp.g('do1')), 'false|true|0'); rollback to s;
select pg_temp.t('aadm', 'asks after it came', $q$select kl_portal_request_do('ZT-IMP')$q$, 'on your portal already');
select pg_temp.v('pg', 'freight: the same sentence', $q$select _rks_do_block_reason(pg_temp.g('ff')) like '%Detention invoice ZDET/i_old on an earlier booking is not paid.%'$q$, 'true'); select pg_temp.v('pg', 'freight of another customer: only theirs', $q$select _rks_do_block_reason(pg_temp.g('ffb')) ~ 'i_old' or not _rks_do_block_reason(pg_temp.g('ffb')) ~ 'i_other'$q$, 'false');
savepoint s; set local session_replication_role = replica;
insert into ff_lifecycle_ticks select (jsonb_populate_record(null::ff_lifecycle_ticks, jsonb_build_object('id', gen_random_uuid(), 'tenant_id', pg_temp.g('K'), 'ff_shipment_id', pg_temp.g('ff'), 'step_id', (select id from lifecycle_steps where code = 'imp_do_release_cha' limit 1), 'step_name', 'DO release to CHA', 'direction', 'Import', 'done_on', current_date, 'skipped', false, 'ticked_at', now(), 'ticked_by', pg_temp.g('docs'), 'note', 'Released without full payment: they pay every Friday'))).*;
set local session_replication_role = origin; select pg_temp.v('pg', 'freight: the same words by somebody else release nothing', $q$select _portal_do_wait(pg_temp.g('ff')) ~ 'i_old'$q$, 'true');
set local session_replication_role = replica; update ff_lifecycle_ticks set ticked_by = pg_temp.g('admin') where ff_shipment_id = pg_temp.g('ff'); select pg_temp.v('pg', 'freight: let out early by an Admin with a reason', $q$select _portal_do_wait(pg_temp.g('ff'))$q$, null);
update invoices set created_at = now() + interval '1 hour' where id = pg_temp.g('i_old'); create or replace function public.kl_local_date(p_at timestamptz) returns date language sql stable as $$ select case when p_at = now() then current_date + 1 else (p_at at time zone 'Asia/Kolkata')::date end $$;
select pg_temp.v('pg', 'freight: a detention invoice made after that holds it again', $q$select _portal_do_wait(pg_temp.g('ff')) ~ 'i_old.*after an Admin released'$q$, 'true'); rollback to s;

\echo == an unpaid detention proforma holds the DO too: a bill stays a proforma until it is paid
savepoint s; set local session_replication_role = replica; update invoices set doc_kind = 'Proforma', type = 'AR' where id = pg_temp.g('i_old'); update invoices set deleted_at = now() where id = pg_temp.g('i_new');
delete from release_overrides where booking_id = pg_temp.g('imp'); insert into release_overrides (tenant_id, booking_id, reason, approved_by, what) values (pg_temp.g('K'), pg_temp.g('imp'), 'made up: local and freight are fine here', 'test', 'DO');
update kl_delivery_orders set voided_at = now() where booking_id = pg_temp.g('imp'); set local session_replication_role = origin;
select pg_temp.t('desk', 'issues the DO', format('select kl_issue_do(%L, %L, current_date + 7)', pg_temp.g('imp'), 'Alpha'), 'ZDET/i_old on an earlier booking');
select pg_temp.v('pg', 'freight the same', $q$select _rks_do_block_reason(pg_temp.g('ff')) like '%ZDET/i_old on an earlier booking%'$q$, 'true');
select pg_temp.t('admin', 'an Admin allows it', format('select kl_release_pass(%L, %L, ''DO'')', pg_temp.g('imp'), 'they pay every Friday')); select pg_temp.t('desk', 'then the DO goes', format('select kl_issue_do(%L, %L, current_date + 7)', pg_temp.g('imp'), 'Alpha')); rollback to s;
\echo == an invoice from before the ERP is not money to pay
savepoint s; set local session_replication_role = replica; update invoices set published_to_portal = true, status = 'Sent', due_date = current_date - 40, locked_at = now(), made_in_erp = false where id = pg_temp.g('i_imp');
update invoices set published_to_portal = true, status = 'Sent', due_date = current_date - 4, locked_at = now() where id = pg_temp.g('i_old'); set local session_replication_role = origin;
select pg_temp.v('aadm', 'nothing left on it, no Pay now; a new one is as before', $q$select string_agg(concat_ws('|', x.invoice_no, p.balance, p.payable, p.settled_on), ' ' order by x.invoice_no) from rks_portal_invoices() x join rks_portal_payable() p on p.id = x.id where x.invoice_no like 'ZDET%'$q$, 'ZDET/i_imp|0|f ZDET/i_old|700.00|t');
select pg_temp.t('aadm', 'reports a payment on it', format($q$select rks_portal_report_payments('[{"invoice":"%s","amount":"700"}]', current_date, 'UTR0001112')$q$, pg_temp.g('i_imp')), 'already paid');
select pg_temp.v('pg', 'a reminder only for the new one', $q$select (portal_send_reminders() > 0)::text || pg_temp.bells('aadm', 'Overdue: invoice ZDET/i_imp') || pg_temp.bells('aadm', 'Overdue: invoice ZDET/i_old')$q$, 'true01'); rollback to s;
\echo == why it waits: a portal login never reads our words
select pg_temp.v(w, 'own or not, freight', $q$select release_blocked_reason(null, pg_temp.g('ff'))$q$, 'This is not released yet. Please send us a message.') from unnest(array['aadm', 'aview', 'badm', 'agt']) w;
select pg_temp.v('badm', 'a booking of another customer', $q$select release_blocked_reason(pg_temp.g('imp'), null)$q$, 'This is not released yet. Please send us a message.');
select pg_temp.v('docs', 'staff still read them', $q$select release_blocked_reason(null, pg_temp.g('ff')) like '%ZDET/i_old%'$q$, 'true'); select pg_temp.t('aadm', 'the full text', $q$select _release_blocked_full(null, pg_temp.g('ff'))$q$, 'permission denied');

\echo == shipping instructions
\set si '{"shipper":" New Shipper ","consignee":"TO ORDER","notify_party":"New Notify","cargo_description":"SILK","packages":"1,200","package_type":"CARTONS","gross_weight_kg":"8,500.5","net_weight_kg":"8000","marks":"N/M","note":"","rate":"99","tenant_id":"x"}'
select pg_temp.t('aview', 'a view-only login', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'), 'cannot send requests'); select pg_temp.t('badm', 'another customer', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'), 'not found');
select pg_temp.t('radm', 'an RKS customer', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'), 'Portal logins only'); select pg_temp.t('aadm', 'after issue', format($q$select kl_portal_send_si('ZT-EXP', %L, null)$q$, :'si'), 'BL is issued'); select pg_temp.t('aadm', 'closed', format($q$select kl_portal_send_si('ZT-OLDC', %L, null)$q$, :'si'), 'closed');
select pg_temp.t('aadm', w, format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'::jsonb || p::jsonb), e) from (values ('no shipper', '{"shipper":" "}', 'Fill in: Shipper'), ('words as weight', '{"gross_weight_kg":"ten"}', 'must be a number'), ('half a package', '{"packages":"1.5"}', 'whole number'), ('nothing', '{"packages":"0"}', 'more than 0'),
  ('net over gross', '{"net_weight_kg":"9000"}', 'more than gross'), ('a long name', jsonb_build_object('shipper', repeat('x', 501))::text, '500 letters')) x(w, p, e);
select pg_temp.t('aadm', 'sends the SI', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si')); select pg_temp.t('aadm', 'sends it again', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'));
select pg_temp.v('pg', 'one waits, clean, nothing extra kept', $q$select count(*) || '|' || (array_agg(form ->> 'packages' || (form ->> 'gross_weight_kg') || (form ->> 'shipper') || (form ?| array['rate', 'note', 'tenant_id'])::text))[1] from portal_doc_asks where booking_id = pg_temp.g('early') and status = 'Sent'$q$, '1|12008500.5New Shipperfalse');
insert into t select 'ask', id from portal_doc_asks where booking_id = pg_temp.g('early') and status = 'Sent';
select pg_temp.v('pg', 'documentation staff hear of it', $q$select (pg_temp.bells('docs', 'Portal request: Shipping%')::int > 0)::text$q$, 'true');
select pg_temp.v('docs', 'staff see old and new', $q$select concat_ws('|', kind, form ->> 'shipper', current ->> 'shipper', record_id = pg_temp.g('early')) from staff_doc_asks() where id = pg_temp.g('ask')$q$, 'nvocc|New Shipper|Alpha Shipper|t');
select pg_temp.t('docs', 'Done without a look', format('select staff_doc_ask_set(%L, %L)', pg_temp.g('ask'), 'Done'), 'Open it and accept'); select pg_temp.t('docs', 'accept without ticks', format('select kl_paper_accept(%L)', pg_temp.g('ask')), 'tick what goes on');
select pg_temp.t('docs', 'sends it back', format('select staff_doc_ask_reject(%L, %L)', pg_temp.g('ask'), 'Give the full address')); select pg_temp.v('aadm', 'the form opens filled', $q$select status || (form ->> 'shipper') from portal_my_doc_asks() where ref = 'ZT-EARLY'$q$, 'OpenNew Shipper'); select pg_temp.v('badm', 'not for another customer', 'select count(*) from portal_my_doc_asks()', '0');
select pg_temp.t('aadm', 'sends it once more', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si')); update t set id = (select a.id from portal_doc_asks a where booking_id = pg_temp.g('early') and status = 'Sent') where k = 'ask';
select pg_temp.v('aadm', 'the one sent back is not asked any more', $q$select string_agg(status, ',') from portal_my_doc_asks() where ref = 'ZT-EARLY'$q$, 'Sent');
select pg_temp.t('other', 'writes on the booking without Documents', format($q$select kl_paper_accept(%L, '{shipper}')$q$, pg_temp.g('ask')), 'do not have access');
savepoint s; set local session_replication_role = replica; insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) values (pg_temp.g('K'), pg_temp.g('early'), 'House', 'Original', 'Issued', 'KLZT0000009'); set local session_replication_role = origin;
select pg_temp.t('docs', 'on an issued BL', format($q$select kl_paper_accept(%L, '{shipper}')$q$, pg_temp.g('ask')), 'BL amendment'); rollback to s;
select pg_temp.t('docs', 'accepts three fields', format($q$select kl_paper_accept(%L, '{shipper,consignee,packages}')$q$, pg_temp.g('ask')));
select pg_temp.v('pg', 'only those three are on the booking', $q$select concat_ws('|', shipper, consignee, consignee_to_order, packages, cargo_description) from bookings where id = pg_temp.g('early')$q$, 'New Shipper|TO ORDER|t|1200|COTTON YARN');
select pg_temp.v('pg', 'the SI step is ticked', $q$select count(*) from booking_milestones where booking_id = pg_temp.g('early') and key = 'lc_si' and completed_at is not null$q$, '1'); select pg_temp.t('docs', 'twice', format($q$select kl_paper_accept(%L, '{shipper}')$q$, pg_temp.g('ask')), 'nothing to accept');
select pg_temp.v('aadm', 'the customer reads Accepted', $q$select status from portal_my_doc_asks() where ref = 'ZT-EARLY'$q$, 'Done');
select pg_temp.t('aadm', 'an SI for freight', format($q$select kl_portal_send_si('ZTF-1', %L, null)$q$, :'si')); insert into t select 'askf', id from portal_doc_asks where ff_shipment_id = pg_temp.g('ff') and form is not null and status = 'Sent';
insert into access_grants (tenant_id, user_id, key) select pg_temp.g('K'), pg_temp.g('docs'), k from unnest(array['kf.documents.view', 'kf.documents.use', 'kf.shipment.view']) k where not exists (select 1 from access_grants g where g.user_id = pg_temp.g('docs') and g.key = k);
select pg_temp.t('docs', 'freight details without the Shipment details tick', format($q$select kl_paper_accept(%L, '{shipper}')$q$, pg_temp.g('askf')), 'do not have access to change this');
savepoint s; insert into access_grants (tenant_id, user_id, key) values (pg_temp.g('K'), pg_temp.g('docs'), 'rb.shipment.view'), (pg_temp.g('K'), pg_temp.g('docs'), 'rb.shipment.use');
select pg_temp.t('docs', 'accepted on freight by documentation staff', format($q$select kl_paper_accept(%L, '{shipper,cargo_description,gross_weight_kg}')$q$, pg_temp.g('askf'))); select pg_temp.v('pg', 'and it is on the shipment', $q$select concat_ws('|', shipper, commodity, gross_weight_kg) from ff_shipments where id = pg_temp.g('ff')$q$, 'New Shipper|SILK|8500.5'); rollback to s;
select pg_temp.t('admin', 'accepted on freight', format($q$select kl_paper_accept(%L, '{shipper,cargo_description,gross_weight_kg}')$q$, pg_temp.g('askf'))); select pg_temp.v('pg', 'on the shipment', $q$select concat_ws('|', shipper, commodity, gross_weight_kg, consignee) from ff_shipments where id = pg_temp.g('ff')$q$, 'New Shipper|SILK|8500.5|Old consignee');
savepoint s; set local session_replication_role = replica; update portal_doc_asks set status = 'Sent' where id = pg_temp.g('askf'); update ff_shipments set house_doc_version = 1 where id = pg_temp.g('ff'); set local session_replication_role = origin;
select pg_temp.t('admin', 'on freight after the House BL', format($q$select kl_paper_accept(%L, '{shipper}')$q$, pg_temp.g('askf')), 'BL is issued'); select pg_temp.v('aadm', 'and no Send SI', $q$select rks_portal_shipment('ZTF-1') ->> 'can_send_si'$q$, 'false'); rollback to s;
select pg_temp.v('aadm', 'who may send an SI', $q$select string_agg(rks_portal_shipment(r) ->> 'can_send_si', ' ' order by n) from unnest(array['ZT-EARLY', 'ZT-EXP', 'ZT-OLDC', 'ZT-CANC', 'ZTF-1']) with ordinality x(r, n)$q$, 'true false false false true'); select pg_temp.v('aview', 'not a view-only login', $q$select rks_portal_shipment('ZT-EARLY') ->> 'can_send_si'$q$, 'false');
\echo == an SI that was sent back is answered in the form, whatever it is called
savepoint s;
select pg_temp.t('admin', 'staff ask in their own words', format($q$select staff_ask_document('customer', %L, %L, 'Shipping instructions', null, null)$q$, pg_temp.g('A'), pg_temp.g('early')));
select pg_temp.t('aadm', 'the form is sent', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si')); select pg_temp.v('aadm', 'nothing is open any more', $q$select count(*) from portal_my_doc_asks() where status = 'Open'$q$, '0');
update t set id = (select a.id from portal_doc_asks a where booking_id = pg_temp.g('early') and status = 'Sent') where k = 'ask';
select pg_temp.t('docs', 'sends it back', format('select staff_doc_ask_reject(%L, %L)', pg_temp.g('ask'), 'The consignee address is wrong'));
select pg_temp.v('pg', 'the notice says where, and opens the form', $q$select (body like '%address is wrong. Open the SI on the booking and send it again.')::text || link from notifications where user_id = pg_temp.g('aadm') and body like '%consignee address is wrong%'$q$, 'true/shipments/ZT-EARLY/si');
insert into storage.objects (bucket_id, name) select 'portal-request-files', pg_temp.g('K') || '/requests/' || thread_id || '/si.pdf' from portal_doc_asks where id = pg_temp.g('ask');
select pg_temp.t('aadm', 'answers with a file in the talk', (select format('select portal_reply(%L, %L, %L)', thread_id, 'Corrected', jsonb_build_array(jsonb_build_object('path', pg_temp.g('K') || '/requests/' || thread_id || '/si.pdf', 'name', 'si.pdf'))) from portal_doc_asks where id = pg_temp.g('ask')));
select pg_temp.v('pg', 'the old form is not back in front of staff', format('select status from portal_doc_asks where id = %L', pg_temp.g('ask')), 'Open');
rollback to s;
\echo == a VGM file
select pg_temp.id('th') \g /dev/null
insert into storage.objects (bucket_id, name) values ('portal-request-files', pg_temp.g('K') || '/requests/' || pg_temp.g('th') || '/v.pdf'), ('booking-documents', pg_temp.g('early') || '/portal/v.pdf'), ('booking-documents', pg_temp.g('bimp') || '/portal/v.pdf');
select pg_temp.t('aadm', 'sends the VGM', format($q$select rks_portal_send_paper('ZT-EARLY', 'VGM', %L, %L)$q$, jsonb_build_array(jsonb_build_object('path', pg_temp.g('K') || '/requests/' || pg_temp.g('th') || '/v.pdf', 'name', 'v.pdf')), pg_temp.g('th')));
insert into t select 'askv', id from portal_doc_asks where thread_id = pg_temp.g('th');
select pg_temp.v('docs', 'on the right booking', $q$select concat_ws('|', kind, ref, form is null) from staff_doc_asks() where id = pg_temp.g('askv')$q$, 'nvocc|ZT-EARLY|t');
select pg_temp.t('docs', 'a file of another booking', format('select kl_paper_accept(%L, null, %L)', pg_temp.g('askv'), jsonb_build_array(jsonb_build_object('path', pg_temp.g('bimp') || '/portal/v.pdf'))), 'did not finish copying');
select pg_temp.t('docs', 'accepts it', format('select kl_paper_accept(%L, null, %L)', pg_temp.g('askv'), jsonb_build_array(jsonb_build_object('path', pg_temp.g('early') || '/portal/v.pdf', 'name', 'v.pdf'))));
select pg_temp.v('pg', 'on the booking, ticked, told once', $q$select (select count(*) from booking_documents where booking_id = pg_temp.g('early') and doc_type = 'VGM') || '|' || (select count(*) from booking_milestones where booking_id = pg_temp.g('early') and key = 'lc_vgm')$q$, '1|1');

\echo == a customer's paper is not shown to an agent
select pg_temp.v('agt', 'not listed', $q$select count(*) from portal_my_documents() where booking_id = pg_temp.g('early')$q$, '0');
insert into t select 'vgmdoc', id from booking_documents where booking_id = pg_temp.g('early') and doc_type = 'VGM'; select pg_temp.v('agt', 'not opened by its number', format('select count(*) from portal_booking_document_file(%L)', pg_temp.g('vgmdoc')), '0');
select pg_temp.id('th2') \g /dev/null
insert into storage.objects (bucket_id, name) values ('portal-request-files', pg_temp.g('K') || '/requests/' || pg_temp.g('th2') || '/h.pdf'), ('booking-documents', pg_temp.g('early') || '/portal/h.pdf');
select pg_temp.t('aadm', 'sends a paper they call HBL', format($q$select rks_portal_send_paper('ZT-EARLY', 'HBL', %L, %L)$q$, jsonb_build_array(jsonb_build_object('path', pg_temp.g('K') || '/requests/' || pg_temp.g('th2') || '/h.pdf', 'name', 'h.pdf')), pg_temp.g('th2')));
select pg_temp.t('docs', 'accepts it', format('select kl_paper_accept(%L, null, %L)', (select id from portal_doc_asks where thread_id = pg_temp.g('th2')), jsonb_build_array(jsonb_build_object('path', pg_temp.g('early') || '/portal/h.pdf', 'name', 'h.pdf'))));
select pg_temp.v('pg', 'it is no House BL of ours, and the agent hears nothing', $q$select (select string_agg(doc_type, ',' order by doc_type) from booking_documents where booking_id = pg_temp.g('early')) || '|' || pg_temp.bells('agt', '%ZT-EARLY%')$q$, 'Customer: HBL,VGM|0');
select pg_temp.v('agt', 'still not listed', $q$select count(*) from portal_my_documents() where booking_id = pg_temp.g('early')$q$, '0');

\echo == the first portal is closed for customers, not for agents
select pg_temp.t('aadm', 'old request', $q$select kl_portal_request('si', pg_temp.g('imp'), '{}')$q$, 'Use the new portal'); select pg_temp.t('aadm', 'old booking form', $q$select kl_portal_request_booking('{}')$q$, 'Ask for a booking');
select pg_temp.t('agt', 'agent request still works', $q$select kl_portal_request('hbl_change', pg_temp.g('imp'), '{"note": "please change"}')$q$); select pg_temp.t('agt', 'agent booking form still asks its own questions', $q$select kl_portal_request_booking('{}')$q$, 'Choose the load port');
select pg_temp.v('pg', 'no rate left in the old box call', $q$select prosrc ~ 'rate_20|dnd_tariff' from pg_proc where proname = 'kl_customer_box_clock'$q$, 'false');

select pg_temp.t('aadm', 'the staff box call', format('select count(*) from kl_box_clock(%L)', pg_temp.g('imp')), 'Not allowed'); select pg_temp.v('agt', 'the agent keeps it', format('select count(*) from kl_box_clock(%L)', pg_temp.g('imp')), '1');

select pg_temp.v('aadm', 'the old lists are empty', 'select (select count(*) from portal_my_bookings()) + (select count(*) from portal_my_milestones())', '0'); select pg_temp.v('agt', 'the agent keeps them', 'select (select count(*) from portal_my_bookings()) > 0 and (select count(*) from portal_my_milestones()) > 0', 'true');

\echo == an NVOCC invoice copy: only who sees the amounts opens it
grant select on ff_shipments to authenticated; -- as on live; the copy lacks it
insert into storage.objects (bucket_id, name) values ('booking-documents', pg_temp.g('imp') || '/portal-invoices/x/y.pdf'), ('booking-documents', pg_temp.g('imp') || '/other/y.pdf');
select pg_temp.v('docs', 'documentation opens the other papers only', format('select string_agg(split_part(name, ''/'', 2), '','') from storage.objects where bucket_id = ''booking-documents'' and name like %L and name like %L', pg_temp.g('imp') || '/%', '%y.pdf'), 'other');
select pg_temp.v('admin', 'an Admin both', format('select count(*) from storage.objects where bucket_id = ''booking-documents'' and name like %L and name like %L', pg_temp.g('imp') || '/%', '%y.pdf'), '2');
\echo == Kinetic says BL, on freight too
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (pg_temp.id('fdr'), pg_temp.g('K'), pg_temp.g('ff'), 'HBL_DRAFT', 1, 'upload', 'Uploaded', 'dr.pdf', 'x/fdr.pdf');
insert into ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version, sent_by_name) values (pg_temp.g('K'), pg_temp.g('ff'), pg_temp.g('fdr'), 1, 'Staff');
select pg_temp.v('pg', 'the notice, and its link', $q$select distinct title || '|' || link from notifications where user_id = pg_temp.g('aadm') and title like '%draft%ZTF-1'$q$, 'BL draft ready for ZTF-1|/hbl-drafts');
\echo == view as customer changes nothing
select pg_temp.id('va') \g /dev/null
update t set id = (select id from portal_accounts where user_id = pg_temp.g('aadm')) where k = 'va';
create function pg_temp.va(what text, q text, want text) returns text language plpgsql as $$ declare e text; r text; begin
  perform pg_temp.me('admin'); perform set_config('request.headers', json_build_object('x-sd-view-as', pg_temp.g('va'))::text, true);
  begin execute q into r; exception when others then e := sqlerrm; end;
  return case when coalesce(e, r) ~* want then 'PASS ' else 'FAIL ' end || 'view as: ' || what || ' [' || coalesce(left(e, 80), left(r, 40), 'nothing') || ']'; end $$;
-- the first look makes the whole transaction read only, so these come last
select pg_temp.va('sees the customer''s bookings', $q$select count(*) from rks_portal_shipments() where kind = 'nvocc'$q$, '^6$');
select pg_temp.va('answers a draft', format(:'answer', (select id from t where k = 'd3'), true, null), 'read-only');
select pg_temp.va('asks for a DO', $q$select kl_portal_request_do('ZT-EARLY')$q$, 'read-only');
select pg_temp.va('sends an SI', format($q$select kl_portal_send_si('ZT-EARLY', %L, null)$q$, :'si'), 'read-only');
\echo == freight: the points of the retest hold at Kinetic too
select pg_temp.pg() \g /dev/null
set local session_replication_role = replica; update ff_shipments set lc_stage = 'Docs pending (MBL check)' where id = pg_temp.g('ff'); insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (pg_temp.id('pfre'), pg_temp.g('K'), pg_temp.g('ff'), 'CUST_FREIGHT_INV', 1, 'upload', 'Uploaded', 'f.pdf', 'x/pfre.pdf'); set local session_replication_role = origin;
select pg_temp.t('admin', 'an invoice file without an approved invoice', format('select set_ff_doc_portal(%L, true)', pg_temp.g('pfre')), 'approved'); select pg_temp.v('aadm', 'our step name', $q$select (select lc_stage from rks_portal_shipments() where ref = 'ZTF-1') || '|' || (rks_portal_shipment('ZTF-1') ->> 'lc_stage')$q$, 'Booked|Booked');
select pg_temp.t('docs', 'the first view as', format('select view_as_portal(%L)', (select id from portal_accounts where user_id = pg_temp.g('aadm') and tenant_id = pg_temp.g('K'))), 'Only an Admin'); select pg_temp.v('docs', 'an agent login, as before', format('select view_as_portal(%L) #>> ''{account,kind}''', (select id from portal_accounts where user_id = pg_temp.g('agt'))), 'agent');
\echo kl-portal-db ok
rollback;
