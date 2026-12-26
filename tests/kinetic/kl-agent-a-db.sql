-- The Kinetic agent portal, SQL 3840 and 3841, as the real logins, on a LOCAL copy that has every file up to 3841 (3842 to 3850 may be there too). Run by kl-agent-db.sh. Made-up people and bookings; rolled back.
\set QUIET 1
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
begin;
grant select on ff_shipments, bookings to authenticated; -- a storage rule for other files reads them, so every upload needs it; a schema copy can lack it
create temp table t (k text primary key, id uuid);
grant all on t to public;
create function pg_temp.g(p text) returns uuid language sql as $$ select id from t where k = p $$;
create function pg_temp.pg() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true), set_config('request.headers', '', true), set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true); end $$;
create function pg_temp.me(p text) returns void language plpgsql as $$ begin perform pg_temp.pg();
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.g(p), 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
create function pg_temp.t(who text, what text, q text, want text default '') returns text language plpgsql as $$ declare e text; r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin if q ~ '^(insert|update)' then execute q; else execute q into r; end if; exception when others then e := sqlerrm; end;
  perform pg_temp.pg();
  if want = '' then return case when e is null then 'PASS ' else 'FAIL ' end || who || ': ' || what || coalesce(' [' || e || ']', ''); end if;
  return case when position(lower(want) in lower(e)) > 0 then 'PASS ' else 'FAIL ' end || who || ' refused: ' || what || ' [' || coalesce(e, 'NOT REFUSED -> ' || coalesce(r, '')) || ']'; end $$;
create function pg_temp.v(who text, what text, q text, want text) returns text language plpgsql as $$ declare r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then r := 'ERROR ' || sqlerrm; end;
  perform pg_temp.pg();
  return case when r is not distinct from want then 'PASS ' else 'FAIL ' end || who || ': ' || what || case when r is distinct from want then ' [' || coalesce(r, 'nothing') || ', wanted ' || coalesce(want, 'nothing') || ']' else '' end; end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ insert into t values (p, gen_random_uuid()) returning id $$;
create function pg_temp.bells(p text, p_like text) returns text language sql as $$ select count(*)::text from notifications n where n.user_id = pg_temp.g(p) and n.title like p_like $$;

-- ---------- people: agents A and B at the same port, C without an agreement, D with one that is over
insert into t select 'K', id from tenants where company_kind = 'kinetic' union all select 'R', id from tenants where company_kind = 'rks';
select pg_temp.id(x) from unnest(array['admin', 'seema', 'plain', 'aadm', 'agate', 'aview', 'badm', 'cadm', 'dadm', 'tadm', 'cust', 'A', 'B', 'C', 'D', 'P', 'DEP']) x \g /dev/null
set session_replication_role = replica;
insert into auth.users (id, email, encrypted_password) select id, k || '@example.test', 'pw-' || k from t where k in ('admin', 'seema', 'plain', 'aadm', 'agate', 'aview', 'badm', 'cadm', 'dadm', 'tadm', 'cust');
insert into profiles (id, name, email, role, status, tenant_id, active_tenant_id) select u.id, 'Person ' || u.k, u.k || '@example.test', case when u.k = 'admin' then 'admin' when u.k in ('seema', 'plain') then 'ops' when u.k = 'cust' then 'customer' else 'agent' end, 'Active', pg_temp.g('K'),
  case when u.k in ('admin', 'seema', 'plain') then pg_temp.g('K') end from t u where u.k in ('admin', 'seema', 'plain', 'aadm', 'agate', 'aview', 'badm', 'cadm', 'dadm', 'tadm', 'cust');
insert into memberships (user_id, tenant_id, role) select id, pg_temp.g('K'), case k when 'admin' then 'admin' else 'ops' end from t where k in ('admin', 'seema', 'plain');
insert into access_grants (tenant_id, user_id, key) select pg_temp.g('K'), pg_temp.g('seema'), k from unnest(array['cust.portal.view', 'kl.portal_requests.view', 'kl.portal_requests.use', 'appr.type.portal_gate_event.view', 'appr.type.portal_gate_event.use', 'kl.equipment.view', 'kl.equipment.use']) k
  union select pg_temp.g('K'), pg_temp.g('seema'), c.requires from access_catalogue c where c.key in ('cust.portal.view', 'kl.portal_requests.use', 'kl.equipment.use') and c.requires is not null;
insert into parties (id, tenant_id, code, legal_name, display_name, status) values (pg_temp.g('P'), pg_temp.g('K'), 'TPA', 'Alpha Test Co', 'Alpha Test Co', 'Active');
insert into agents (id, tenant_id, name, status, ports_covered) values (pg_temp.g('A'), pg_temp.g('K'), 'Demo Agent One', 'Active', '{}'), (pg_temp.g('B'), pg_temp.g('K'), 'Demo Agent Two', 'Active', '{Jebel Ali}'), (pg_temp.g('C'), pg_temp.g('K'), 'Demo Agent Three', 'Active', '{Jebel Ali}'), (pg_temp.g('D'), pg_temp.g('K'), 'Demo Agent Four', 'Active', '{Jebel Ali}');
insert into kl_agency_agreements (tenant_id, ref, agent_id, port, status, valid_from, valid_to, signed_files) select pg_temp.g('K'), 'ZT-AG-' || a, pg_temp.g(a), p, s, current_date - 100, current_date + u, '[{"path": "x"}]' from (values ('A', 'Jebel Ali, AE', 'active', 100), ('B', 'Jebel Ali', 'active', 100), ('C', 'Jebel Ali', 'draft', 100), ('D', 'Jebel Ali', 'active', -5)) x(a, p, s, u);
insert into portal_accounts (user_id, tenant_id, kind, party_id, agent_id, portal_role, is_test, created_at) select pg_temp.g(u), pg_temp.g('K'), 'agent', null, pg_temp.g(a), r, u = 'tadm', now() - interval '100 days' from (values ('aadm', 'A', 'Admin'), ('agate', 'A', 'Gate moves'), ('aview', 'A', 'Viewer'), ('badm', 'B', 'Admin'), ('cadm', 'C', 'Admin'), ('dadm', 'D', 'Admin'), ('tadm', 'A', 'Admin')) x(u, a, r)
  union all select pg_temp.g('cust'), pg_temp.g('K'), 'customer', pg_temp.g('P'), null, 'Admin', false, now();
insert into empty_depots (id, tenant_id, name) values (pg_temp.g('DEP'), pg_temp.g('K'), 'Demo Depot');

-- ---------- bookings
select pg_temp.id(x) from unnest(array['apod', 'apol', 'anew', 'bpod', 'none', 'void', 'tst', 'ourp', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'doc']) x \g /dev/null
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, freight_terms, workflow_status, booking_party_id, booking_party_name, container_type, container_qty, booking_date, origin_agent_id, destination_agent_id, pod_agent_id, consignee, free_days_dest, voided, void_reason, is_test)
select pg_temp.g(k), pg_temp.g('K'), 'ZT-' || upper(k), 'nvocc', d, pol, pod, 'Collect', 'Booked', pg_temp.g('P')::text, 'Alpha Test Co', '20GP', 1, current_date - 10, pg_temp.g(o)::text, pg_temp.g(de)::text, pg_temp.g(po), k || ' Consignee' || E'\nStreet 1', 14, k = 'void', case when k = 'void' then 'made by mistake' end, k = 'tst'
  from (values ('apod', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', null, null, 'A'), ('apol', 'Import', 'JEBEL ALI', 'NHAVA SHEVA', 'A', null, null), ('anew', 'Export', 'MUNDRA', 'JEBEL ALI', null, 'A', null), ('bpod', 'Export', 'MUNDRA', 'JEBEL ALI', null, null, 'B'),
    ('none', 'Export', 'MUNDRA', 'JEBEL ALI', null, null, null), ('void', 'Export', 'MUNDRA', 'JEBEL ALI', null, null, 'A'), ('tst', 'Export', 'MUNDRA', 'JEBEL ALI', null, null, 'A'), ('ourp', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', 'A', null, null)) x(k, d, pol, pod, o, de, po);
-- c1 full with the consignee of A, c2 of B, c3 empty at the port, c4 empty kept for B, c5 empty elsewhere, c6 on board on A's import, c7 full at the port with no booking
insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, current_booking_id, current_port, current_depot_id, current_agent_id, last_event_at)
select pg_temp.g(k), pg_temp.g('K'), 'TESU200000' || right(k, 1), '20', 'GP', s, pg_temp.g(b), p, case when s in ('available', 'empty_returned') then pg_temp.g('DEP') end, pg_temp.g(a), now() - interval '4 days'
  from (values ('c1', 'full_out', 'apod', 'JEBEL ALI', 'A'), ('c2', 'full_out', 'bpod', 'JEBEL ALI', 'A'), ('c3', 'available', null, 'JEBEL ALI', null), ('c4', 'available', null, 'Jebel Ali', null), ('c5', 'available', null, 'MUNDRA', 'A'), ('c6', 'on_vessel', 'apol', 'JEBEL ALI', null), ('c7', 'discharged', null, 'JEBEL ALI', 'A')) x(k, s, b, p, a);
insert into booking_containers (tenant_id, booking_id, container_id, size_group, picked_at) select pg_temp.g('K'), pg_temp.g(b), pg_temp.g(c), '20GP', case when c <> 'c4' then now() - interval '9 days' end from (values ('apod', 'c1'), ('bpod', 'c2'), ('bpod', 'c4'), ('apol', 'c6')) x(b, c);
insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) select pg_temp.g('K'), pg_temp.g(c), e, now() - d * interval '1 day', pg_temp.g(b), 'staff' from (values ('c1', 'discharge', 6, 'apod'), ('c1', 'gate_out_port', 4, 'apod'), ('c2', 'gate_out_port', 4, 'bpod'), ('c6', 'load', 4, 'apol')) x(c, e, d, b);
insert into booking_documents (id, tenant_id, booking_id, doc_type, storage_path) values (pg_temp.g('doc'), pg_temp.g('K'), pg_temp.g('apod'), 'HBL', pg_temp.g('apod') || '/hbl.pdf');
insert into bls (tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number) values (pg_temp.g('K'), pg_temp.g('apod'), 'House', 'Original', 'Draft', 'Draft', 'KLZT0000001');
delete from access_grants where user_id = pg_temp.g('plain');
set session_replication_role = origin;
update kl_settings set value = 'false' where key = 'agent_portal' and tenant_id = pg_temp.g('K');

\echo == the switch off: staff have nothing of it, as today
select pg_temp.t('admin', 'an agent login', format($q$select agent_staff_login_precheck(%L, 'new@example.test', 'New Person', 'Admin')$q$, pg_temp.g('A')), 'Only an Admin');
select pg_temp.v('admin', 'the overview is empty', format('select agent_staff_overview(%L)::text', pg_temp.g('A')), null);
select pg_temp.v('admin', 'the list of logins has customers only', $q$select count(*) from portal_staff_all_logins() where kind = 'agent'$q$, '0');
select pg_temp.t('admin', 'View as an agent', format('select portal_view_as_start(%L)', (select id from portal_accounts where user_id = pg_temp.g('aadm'))), 'Only an Admin can view');
update kl_settings set value = 'true' where key = 'agent_portal' and tenant_id = pg_temp.g('K');

\echo == which bookings
create function pg_temp.mine() returns text language sql security definer set search_path = public, pg_temp as $$ select coalesce(string_agg(b.booking_ref || ' ' || _kl_agent_end(b.id), ', ' order by b.booking_ref), '-') from _kl_agent_mine() m join bookings b on b.id = m $$;
select pg_temp.v(w, 'their bookings', 'select pg_temp.mine()', x) from (values ('aadm', 'ZT-ANEW POD, ZT-APOD POD, ZT-APOL POL'), ('aview', 'ZT-ANEW POD, ZT-APOD POD, ZT-APOL POL'), ('badm', 'ZT-BPOD POD'), ('cadm', '-'), ('dadm', '-'), ('cust', '-'), ('admin', '-'), ('plain', '-'), ('tadm', 'ZT-ANEW POD, ZT-APOD POD, ZT-APOL POL, ZT-TST POD')) x(w, x);
select pg_temp.v('aadm', 'another agent''s booking has no end', format($q$select coalesce(kl_agent_my_bookings.booking_ref, 'x') from kl_agent_my_bookings() where booking_id = %L$q$, pg_temp.g('bpod')), null);
select pg_temp.v('aadm', 'a draft BL has no number yet', $q$select coalesce(hbl_no, 'none') from kl_agent_my_bookings() where booking_ref = 'ZT-APOD'$q$, 'none');
select pg_temp.v('aadm', 'the internal reads', format('select concat_ws(%L, portal_can_see_booking(%L), portal_can_see_booking(%L), portal_can_see_booking(null))', ' ', pg_temp.g('apod'), pg_temp.g('bpod')), 't f f');
select pg_temp.v('cust', 'a customer still sees their own', format('select concat_ws(%L, portal_can_see_booking(%L), portal_can_see_booking(null))', ' ', pg_temp.g('bpod')), 't f');
select pg_temp.t('aadm', 'the helper itself', 'select count(*) from _kl_agent_mine()', 'permission denied');
select pg_temp.v('aadm', 'no document by itself', format('select (select count(*) from portal_my_documents()) + (select count(*) from portal_booking_document_file(%L))', pg_temp.g('doc')), '0');
insert into booking_documents (tenant_id, booking_id, doc_type, storage_path) values (pg_temp.g('K'), pg_temp.g('apod'), 'ARRIVAL_NOTICE', pg_temp.g('apod') || '/an.pdf');
select pg_temp.v('pg', 'and no notice of one', $q$select pg_temp.bells('aadm', '%')$q$, '0');
select pg_temp.v('aadm', 'no table is open: ' || x, format('select count(*) from %s', x), '0') from unnest(array['bookings', 'bls', 'containers', 'booking_containers', 'container_events', 'booking_amendments', 'container_activities', 'booking_messages', 'kl_agency_agreements', 'kl_gate_eirs', 'approvals', 'agents', 'parties', 'empty_depots', 'kl_settings', 'storage.objects']) x;
select pg_temp.t('aadm', 'the activity record', 'select count(*) from portal_activity', 'permission denied');

\echo == the containers
create function pg_temp.boxes() returns text language sql as $$ select coalesce(string_agg(right(x ->> 'no', 1) || ':' || coalesce(x ->> 'ref', 'empty'), ' ' order by x ->> 'no'), '-') from jsonb_array_elements(kl_agent_boxes()) x $$;
select pg_temp.v(w, 'boxes', 'select pg_temp.boxes()', x) from (values ('aadm', '1:ZT-APOD 3:empty 6:ZT-APOL'), ('badm', '2:ZT-BPOD 3:empty 4:ZT-BPOD'), ('cadm', '-'), ('dadm', '-')) x(w, x);
select pg_temp.t(w, 'boxes', 'select kl_agent_boxes()', 'portal') from unnest(array['cust', 'admin', 'plain']) w;
select pg_temp.v('aadm', 'the older list is the same', $q$select string_agg(right(container_no, 1) || ':' || coalesce(booking_ref, 'empty'), ' ' order by container_no) from kl_agent_boxes_at_my_port()$q$, '1:ZT-APOD 3:empty 6:ZT-APOL');
select pg_temp.v('aadm', 'one box', $q$select concat_ws('|', x ->> 'size', x ->> 'state', x ->> 'port', x ->> 'consignee', x ->> 'last_move', x ->> 'pending', x ->> 'not_matched') from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000001'$q$, '20GP|With consignee|JEBEL ALI|apod Consignee|Delivered to the consignee|false');
select pg_temp.v('aadm', 'an empty: depot, no customer', $q$select concat_ws('|', x ->> 'state', x ->> 'depot', x -> 'ref', x -> 'consignee', x -> 'free_left') from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000003'$q$, 'Empty in depot|Demo Depot|null|null|null');
select pg_temp.v('aadm', 'nothing of the other agent', $q$select kl_agent_boxes()::text ~ '(bpod|BPOD|Two|Alpha)'$q$, 'false');

\echo == the EIR file
create function pg_temp.path(p_agent text, p_name text, p_folder text default 'agent-eir') returns text language sql as $$ select pg_temp.g('K') || '/' || p_folder || '/' || pg_temp.g(p_agent) || '/00000000-0000-4000-8000-000000000001/' || p_name $$;
create function pg_temp.put(p_path text, p_type text default 'application/pdf', p_size int default 1000) returns text language sql as $$ select format($q$insert into storage.objects (bucket_id, name, metadata) values ('ff-doc-files', %L, %L)$q$, p_path, jsonb_build_object('mimetype', p_type, 'size', p_size)) $$;
select pg_temp.t('agate', 'its own folder', pg_temp.put(pg_temp.path('A', 'eir.pdf')));
select pg_temp.t('agate', 'a photo', pg_temp.put(pg_temp.path('A', 'p1.jpg'), 'image/jpeg'));
select pg_temp.t('agate', 'a big photo is stopped later', pg_temp.put(pg_temp.path('A', 'big.jpg'), 'image/jpeg', 11000000));
select pg_temp.t('agate', 'a web page under the name of a PDF is stopped later', pg_temp.put(pg_temp.path('A', 'web.pdf'), 'text/html'));
select pg_temp.t(w, x, pg_temp.put(p), 'row-level security') from (values ('agate', 'the folder of another agent', pg_temp.path('B', 'eir.pdf')), ('agate', 'another file type', pg_temp.path('A', 'eir.html')), ('agate', 'the staff folder', pg_temp.g('K') || '/portal-docs/x/y.pdf'), ('agate', 'no uuid folder', pg_temp.g('K') || '/agent-eir/' || pg_temp.g('A') || '/eir.pdf'),
  ('aview', 'a Viewer', pg_temp.path('A', 'v.pdf')), ('cadm', 'an agent without an agreement', pg_temp.path('C', 'c.pdf')), ('cust', 'a customer', pg_temp.path('A', 'k.pdf'))) x(w, x, p);
select pg_temp.v(w, 'reads the stored files', $q$select count(*) from storage.objects where name like '%/agent-eir/%'$q$, n) from (values ('agate', '0'), ('badm', '0'), ('cust', '0'), ('plain', '0'), ('seema', '4'), ('admin', '4')) x(w, n);

\echo == sending a move
create function pg_temp.f(p_eir text, variadic p_photos text[] default '{}') returns jsonb language sql as $$ select jsonb_build_object('eir', case when p_eir is not null then jsonb_build_object('path', p_eir, 'name', 'my eir.pdf', 'type', 'application/pdf', 'size', 1) end, 'photos', coalesce((select jsonb_agg(jsonb_build_object('path', x, 'name', 'p.jpg')) from unnest(p_photos) x), '[]')) $$;
create function pg_temp.mv(p_id text, p_no text, p_event text, p_files jsonb, p_cond text default null, p_depot text default 'demo depot', p_ago interval default '1 hour') returns text language sql as $$ select format('select kl_agent_move_send(%L, %L, %L, %L, %L, %L, %L, %L)', p_id, p_no, p_event, now() - p_ago, p_depot, p_cond, p_files, 'a note') $$;
\set m1 '''00000000-0000-4000-9000-000000000001'''
\set e 'pg_temp.path(''A'', ''eir.pdf'')'
\set p 'pg_temp.path(''A'', ''p1.jpg'')'
select pg_temp.t('agate', 'the old call', $q$select kl_agent_report_gate_move('TESU2000001', 'gate_in_depot', now(), 'x', 'sound', 'eir.pdf')$q$, 'with its EIR file');
select pg_temp.t('agate', 'round the form, by the general call', format($q$select kl_portal_request('gate_event', null, '{"container_id": "%s", "event": "gate_in_depot"}', null)$q$, pg_temp.g('c2')), 'with its EIR file');
select pg_temp.t('agate', 'no EIR', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', '{}'), 'Attach the EIR');
select pg_temp.t('agate', 'an EIR that was never uploaded', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(pg_temp.path('A', 'no.pdf'))), 'did not arrive');
select pg_temp.t('agate', 'the EIR of another agent', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(pg_temp.path('B', 'eir.pdf'))), 'Upload the EIR again');
select pg_temp.t('agate', 'not a PDF', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(pg_temp.path('A', 'web.pdf'))), 'must be a PDF');
select pg_temp.t('agate', 'damaged without photos', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e), 'damaged'), 'photos of the damage');
select pg_temp.t('agate', 'a photo over 10 MB', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e, pg_temp.path('A', 'big.jpg')), 'damaged'), 'up to 10 MB');
select pg_temp.t('agate', 'a survey damaged without photos', pg_temp.mv(:m1, 'TESU2000003', 'survey_damaged', '{}'), 'photos of the damage');
select pg_temp.t('agate', 'no depot', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e), 'sound', ''), 'which depot');
select pg_temp.t('agate', 'a time to come', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e), 'sound', 'x', '-2 hours'), 'in the future');
select pg_temp.t('agate', 'a move that is not theirs', pg_temp.mv(:m1, 'TESU2000001', 'load', pg_temp.f(:e)), 'Pick the move');
select pg_temp.t('agate', 'the box of the other agent', pg_temp.mv(:m1, 'TESU2000002', 'gate_in_depot', pg_temp.f(:e)), 'not on your bookings');
select pg_temp.t('agate', 'the empty kept for the other agent', pg_temp.mv(:m1, 'TESU2000004', 'gate_out_depot', pg_temp.f(:e)), 'not on your bookings');
select pg_temp.t('agate', 'a move at the other port', pg_temp.mv(:m1, 'TESU2000006', 'discharge', '{}'), 'at the other port');
select pg_temp.t('aview', 'a Viewer sends', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e)), 'cannot record gate moves');
select pg_temp.t('cadm', 'no agreement', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e)), 'agreement with us is not active');
select pg_temp.t('dadm', 'an agreement that is over', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e)), 'agreement with us is not active');
select pg_temp.t(w, 'sends', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e)), 'portal') from unnest(array['cust', 'admin']) w;
select pg_temp.t('agate', 'a damaged return with EIR and photo', pg_temp.mv(:m1, 'tesu 2000001', 'gate_in_depot', pg_temp.f(:e, :p), 'damaged'));
select pg_temp.t('agate', 'the same press again', pg_temp.mv(:m1, 'TESU2000001', 'gate_in_depot', pg_temp.f(:e, :p), 'damaged'));
select pg_temp.v('pg', 'is still one move', $q$select count(*) from approvals where entity_type = 'portal_gate_event' and payload ->> 'container_no' = 'TESU2000001'$q$, '1');
select pg_temp.t('agate', 'the general call stays closed after a move', format($q$select kl_portal_request('survey', null, '{"container_id": "%s"}', null)$q$, pg_temp.g('c2')), 'with its EIR file');
select pg_temp.t('aadm', 'a colleague sends it too', pg_temp.mv('00000000-0000-4000-9000-000000000002', 'TESU2000001', 'gate_in_depot', pg_temp.f(:e)), 'already waiting');
select pg_temp.v('aadm', 'the office sees the move', $q$select concat_ws('|', x ->> 'no', x ->> 'event', x ->> 'depot', x ->> 'condition', x ->> 'eir_name', x ->> 'photos', x ->> 'status', x ->> 'sent_by') from jsonb_array_elements(kl_agent_moves()) x$q$, 'TESU2000001|gate_in_depot|demo depot|damaged|my eir.pdf|1|Waiting|Person agate');
select pg_temp.v('badm', 'the other agent does not', 'select jsonb_array_length(kl_agent_moves())', '0');
select pg_temp.v('aadm', 'the box says it waits', $q$select x ->> 'pending' from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000001'$q$, 'true');
select pg_temp.v('pg', 'told once: ' || w, format($q$select count(*) from notifications where user_id = %L and body like '%%Gate Event from the agent portal%%'$q$, pg_temp.g(w)), n) from (values ('admin', '1'), ('seema', '1'), ('plain', '0')) x(w, n);
select pg_temp.v('pg', 'the move is in the activity record', format($q$select ref from portal_activity where agent_id = %L and action = 'Reported a gate move'$q$, pg_temp.g('A')), 'TESU2000001 Empty returned to the depot');

\echo == staff accept, and refuse
create function pg_temp.appr(p_no text, p_event text) returns uuid language sql as $$ select id from approvals where entity_type = 'portal_gate_event' and payload ->> 'container_no' = p_no and payload ->> 'event' = p_event order by requested_at desc limit 1 $$;
select pg_temp.t(w, 'accepts', format('select kl_decide_portal_request(%L, true)', pg_temp.appr('TESU2000001', 'gate_in_depot')), 'allowed') from unnest(array['plain', 'badm', 'agate']) w;
select pg_temp.t('seema', 'accepts', format('select kl_decide_portal_request(%L, true)', pg_temp.appr('TESU2000001', 'gate_in_depot')));
select pg_temp.v('pg', 'the box is back and damaged, at the depot', format($q$select concat_ws('|', fleet_status, current_port, current_depot_id = %L, current_booking_id is null) from containers where container_no = 'TESU2000001'$q$, pg_temp.g('DEP')), 'damaged|JEBEL ALI|t|t');
select pg_temp.v('pg', 'its gate EIR has the file and the photo', format($q$select concat_ws('|', direction, condition, booking_id = %L, depot_id = %L, eir_file ->> 'name', eir_file ->> 'bucket', jsonb_array_length(photos), created_by_name, remark) from kl_gate_eirs where container_id = %L$q$, pg_temp.g('apod'), pg_temp.g('DEP'), pg_temp.g('c1')), 'in|damaged|t|t|my eir.pdf|ff-doc-files|1|Demo Agent One, accepted by Person seema|a note');
create function pg_temp.fix(p_path text) returns text language sql as $$ select format('select kl_gate_eir_save(%L, %L, %L, %L, %L, %L, %L, %L, %L, null, %L, %L)', e.id, e.container_id, 'in', e.gate_at, e.depot_id, null, 'EIR 77', 'damaged', 'S1', e.photos, case when p_path is null then e.eir_file else e.eir_file || jsonb_build_object('path', p_path) end) from kl_gate_eirs e where container_id = pg_temp.g('c1') $$;
select pg_temp.t('seema', 'types the EIR number later, the files stay', pg_temp.fix(null));
select pg_temp.t('seema', 'puts another file of an agent on it', pg_temp.fix(pg_temp.path('B', 'eir.pdf')), 'not in this box');
select pg_temp.v('pg', 'the office is told once', $q$select concat(pg_temp.bells('agate', 'Gate move of TESU2000001 approved'), pg_temp.bells('aadm', 'Gate move of TESU2000001 approved'), pg_temp.bells('agate', '%'), pg_temp.bells('badm', '%'))$q$, '1110');
select pg_temp.v('aadm', 'it reads Accepted', $q$select kl_agent_moves() -> 0 ->> 'status'$q$, 'Accepted');
select pg_temp.v('aadm', 'the empty shows without the customer', $q$select concat_ws('|', x ->> 'state', x -> 'ref', x -> 'consignee') from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000001'$q$, 'Damaged|null|null');
select pg_temp.v('badm', 'to both agents', $q$select x ->> 'state' from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000001'$q$, 'Damaged');
select pg_temp.t('agate', 'a pick-up from an unknown depot, no booking', pg_temp.mv('00000000-0000-4000-9000-000000000003', 'TESU2000003', 'gate_out_depot', pg_temp.f(:e), 'sound', 'Nowhere'));
select pg_temp.v('pg', 'staff see which agent sent it', format($q$select payload ->> 'agent' = (select name from agents where id = %L) from approvals where id = %L$q$, pg_temp.g('A'), pg_temp.appr('TESU2000003', 'gate_out_depot')), 'true');
select pg_temp.v('pg', 'staff see what to look at', format($q$select payload ->> 'not_matched' from approvals where id = %L$q$, pg_temp.appr('TESU2000003', 'gate_out_depot')), 'The container is not on a booking. The depot Nowhere is not in our list');
select pg_temp.t('seema', 'does not accept', format($q$select kl_decide_portal_request(%L, false, 'No booking for it')$q$, pg_temp.appr('TESU2000003', 'gate_out_depot')));
select pg_temp.v('aadm', 'the reason shows', $q$select concat_ws('|', (select concat_ws('|', x ->> 'status', x ->> 'reason') from jsonb_array_elements(kl_agent_moves()) x where x ->> 'no' = 'TESU2000003'), (select x ->> 'not_matched' from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000003'))$q$, 'Not accepted|No booking for it|Not accepted: No booking for it');
select pg_temp.v('badm', 'not to the other agent', $q$select x -> 'not_matched' from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000003'$q$, 'null');
savepoint note;
select pg_temp.pg() \g /dev/null
set session_replication_role = replica;
update approvals set decided_at = now() - interval '1 hour' where id = pg_temp.appr('TESU2000003', 'gate_out_depot');
insert into container_events (tenant_id, container_id, event, event_at, source) select pg_temp.g('K'), id, 'survey_sound', now() - interval '9 days', 'staff' from containers where container_no = 'TESU2000003' and tenant_id = pg_temp.g('K');
set session_replication_role = origin;
select pg_temp.v('aadm', 'the refusal goes away once a later move is recorded, also one of an earlier day', $q$select x -> 'not_matched' from jsonb_array_elements(kl_agent_boxes()) x where x ->> 'no' = 'TESU2000003'$q$, 'null');
rollback to note;

\echo == logins: an active agreement and a port, 5, by an Admin
create function pg_temp.pre(p_agent text, p_email text default 'new@example.test', p_role text default 'Gate moves') returns text language sql as $$ select format('select agent_staff_login_precheck(%L, %L, %L, %L)', pg_temp.g(p_agent), p_email, 'New Person', p_role) $$;
select pg_temp.t(w, 'adds a login', pg_temp.pre('A'), 'Only an Admin') from unnest(array['seema', 'plain', 'aadm', 'cust']) w;
select pg_temp.t('admin', 'without an agreement', pg_temp.pre('C'), 'Missing: an active agreement');
select pg_temp.t('admin', 'with one that is over', pg_temp.pre('D'), 'Missing: an active agreement');
select pg_temp.t('admin', 'an unknown role', pg_temp.pre('A', p_role => 'Booker'), 'Pick a role');
select pg_temp.t('admin', 'a staff email', pg_temp.pre('A', 'seema@example.test'), 'staff login');
select pg_temp.t('admin', 'an email that has a login', pg_temp.pre('A', 'badm@example.test'), 'already has a portal login');
select pg_temp.t('admin', 'all is well', pg_temp.pre('A'));
select pg_temp.t('admin', 'the finish is not for a browser', format('select agent_staff_login_finish(%L, %L, %L, %L, %L, %L, %L, true)', pg_temp.g('admin'), pg_temp.g('K'), pg_temp.g('admin'), pg_temp.g('A'), 'x', 'x@example.test', 'Admin'), 'permission denied');
create function pg_temp.make(p_k text, p_agent text, p_actor text default 'admin') returns text language plpgsql as $$ begin perform pg_temp.id(p_k); insert into auth.users (id, email, encrypted_password) values (pg_temp.g(p_k), p_k || '@example.test', 'temp-' || p_k);
  insert into profiles (id, name, email) values (pg_temp.g(p_k), 'x', p_k || '@example.test') on conflict do nothing; perform portal_temp_password_mark(pg_temp.g(p_k), pg_temp.g(p_actor));
  return agent_staff_login_finish(pg_temp.g(p_actor), pg_temp.g('K'), pg_temp.g(p_k), pg_temp.g(p_agent), 'Person ' || p_k, p_k || '@example.test', 'Admin', true)::text; end $$;
select pg_temp.t('pg', 'the login is made', $q$select pg_temp.make('n1', 'A')$q$);
select pg_temp.t('pg', 'not for a caller who is no Admin', $q$select pg_temp.make('nx', 'A', 'seema')$q$, 'cannot add agent logins');
select pg_temp.v('n1', 'the temporary password opens nothing', $q$select concat_ws('|', portal_must_change_password(), portal_kind(), portal_agent_id(), pg_temp.mine(), kl_agent_boxes(), kl_agent_moves(), jsonb_array_length(to_jsonb(kl_portal_agent_ports())))$q$, 't|agent|-|[]|[]|0');
select pg_temp.t('n1', 'sends a message with it', $q$select portal_new_thread(null, 'Hello', 'Hello')$q$, 'Portal logins only');
select pg_temp.t('n1', 'sends a move with it', pg_temp.mv(:m1, 'TESU2000003', 'gate_out_depot', pg_temp.f(:e)), 'Set your own password first');
select pg_temp.t('n1', 'asks for a booking with it', $q$select kl_portal_request_booking('{"pol":"JEBEL ALI","pod":"MUNDRA","containerQty":"1","commodity":"YARN"}')$q$, 'own password');
select pg_temp.t('n1', 'the profile with it', 'select portal_profile()', 'Portal logins only');
select pg_temp.t('n1', 'adds a file with it', pg_temp.put(pg_temp.path('A', 'n1.pdf')), 'row-level security');
update auth.users set encrypted_password = 'their own' where id = pg_temp.g('n1');
select pg_temp.v('n1', 'their own password opens the portal', 'select pg_temp.mine()', 'ZT-ANEW POD, ZT-APOD POD, ZT-APOL POL');
select pg_temp.t('pg', 'the fifth login', $q$select pg_temp.make('n2', 'A')$q$);
select pg_temp.t('admin', 'the sixth', pg_temp.pre('A'), 'already has 5 logins');
select pg_temp.t('admin', 'the sixth, linked by hand', format($q$insert into portal_accounts (user_id, tenant_id, kind, agent_id) values (%L, %L, 'agent', %L)$q$, pg_temp.g('DEP'), pg_temp.g('K'), pg_temp.g('A')), 'already has 5 logins');
select pg_temp.t('admin', 'linked by hand without an agreement', format($q$update portal_accounts set agent_id = %L where user_id = %L$q$, pg_temp.g('C'), pg_temp.g('n2')), 'Missing: an active agreement');
select pg_temp.t('seema', 'allows one more', format('select agent_login_limit_raise(%L)', pg_temp.g('A')), 'Only an Admin');
select pg_temp.v('admin', 'allows one more', format('select agent_login_limit_raise(%L)', pg_temp.g('A')), '6');
select pg_temp.t('admin', 'the sixth now', pg_temp.pre('A'));
select pg_temp.v('admin', 'the logins', format($q$select string_agg(split_part(email, '@', 1) || ' ' || portal_role, ', ' order by email) from agent_staff_logins(%L)$q$, pg_temp.g('A')), 'aadm Admin, agate Gate moves, aview Viewer, n1 Admin, n2 Admin, tadm Admin');
select pg_temp.v(w, 'the logins', format('select count(*) from agent_staff_logins(%L)', pg_temp.g('A')), '0') from unnest(array['seema', 'aadm', 'cust']) w;
select pg_temp.v('admin', 'the overview', format($q$select concat_ws('|', o ->> 'limit', o ->> 'agreement', o ->> 'ports', o ->> 'missing', jsonb_array_length(o -> 'must_change'), jsonb_array_length(o -> 'requests')) from agent_staff_overview(%L) o$q$, pg_temp.g('A')), '6|ZT-AG-A|["Jebel Ali, AE"]|[]|1|0');
select pg_temp.v('admin', 'the overview of one without an agreement', format($q$select agent_staff_overview(%L) ->> 'missing'$q$, pg_temp.g('C')), '["an active agreement"]');
select pg_temp.v('admin', 'the 90 day list has agents', $q$select concat_ws('|', customer, kind, party_id is null, agent_id is not null, unused) from portal_staff_all_logins() where email = 'aadm@example.test'$q$, 'Demo Agent One|agent|t|t|t');
select pg_temp.v('pg', 'a new login leaves history', format($q$select count(*) from audit_log where action = 'PORTAL_LOGIN_ADDED' and new_data ->> 'agent_id' = %L$q$, pg_temp.g('A')), '2');
create function pg_temp.acc(p text) returns uuid language sql security definer set search_path = public, pg_temp as $$ select id from portal_accounts where user_id = pg_temp.g(p) $$;
select pg_temp.t('admin', 'changes a role', format($q$select agent_staff_login_role(%L, 'Accounts')$q$, pg_temp.acc('n2')));
select pg_temp.t('admin', 'a new password', format('select agent_staff_login_reset_check(%L)', pg_temp.acc('n2')));
select pg_temp.t('admin', 'the agent calls on a customer login', format('select agent_staff_login_reset_check(%L)', pg_temp.acc('cust')), 'Login not found');
select pg_temp.t('admin', 'the agent calls remove a customer login', format('select agent_staff_login_remove(%L)', pg_temp.acc('cust')), 'Login not found');
select pg_temp.t('admin', 'the customer calls on an agent login', format('select portal_staff_login_remove(%L)', pg_temp.acc('n2')), 'Login not found');
select pg_temp.t(w, 'removes a login', format('select agent_staff_login_remove(%L)', pg_temp.acc('n2')), 'Only an Admin') from unnest(array['seema', 'aadm']) w;
select pg_temp.t('admin', 'removes a login', format('select agent_staff_login_remove(%L)', pg_temp.acc('n2')));

\echo == a colleague, asked for by the agent's own Admin
select pg_temp.t('agate', 'asks', $q$select portal_invite('Colleague One', 'coll@example.test', 'Gate moves')$q$, 'Only your company Admin');
select pg_temp.t('aadm', 'asks', $q$select portal_invite('Colleague One', 'coll@example.test', 'Gate moves')$q$);
select pg_temp.v('admin', 'the request is on the agent''s page', format($q$select r ->> 'email' || ' ' || (r ->> 'approved') from jsonb_array_elements(agent_staff_overview(%L) -> 'requests') r$q$, pg_temp.g('A')), 'coll@example.test false');
create function pg_temp.req() returns uuid language sql security definer set search_path = public, pg_temp as $$ select id from portal_login_requests where email = 'coll@example.test' $$;
insert into access_grants (tenant_id, user_id, key) values (pg_temp.g('K'), pg_temp.g('seema'), 'appr.type.portal_account.view'), (pg_temp.g('K'), pg_temp.g('seema'), 'appr.type.portal_account.use') on conflict do nothing;
select pg_temp.t('seema', 'approves', format('select decide_login_request(%L, true)', pg_temp.req()), 'Only an Admin');
select pg_temp.t('admin', 'approves', format('select decide_login_request(%L, true)', pg_temp.req()));
select pg_temp.v('admin', 'it waits to be made', format($q$select r ->> 'approved' from jsonb_array_elements(agent_staff_overview(%L) -> 'requests') r$q$, pg_temp.g('A')), 'true');
select pg_temp.v('pg', 'they are told, with a link of theirs', format($q$select string_agg(link, ',') from notifications where user_id = %L and type = 'request_decided'$q$, pg_temp.g('aadm')), '/agent/profile');
select pg_temp.t('pg', 'the login is made', $q$select pg_temp.make('coll', 'A')$q$);
select pg_temp.v('admin', 'the request is done', format($q$select jsonb_array_length(agent_staff_overview(%L) -> 'requests')$q$, pg_temp.g('A')), '0');

\echo == the signed agreement file
savepoint f;
update kl_agency_agreements set signed_files = '[]' where agent_id = pg_temp.g('A');
select pg_temp.t('admin', 'a login without the signed file', pg_temp.pre('A'), 'Missing: the signed agreement file');
select pg_temp.v('aadm', 'the logins that are there stay open', $q$select kl_agent_access() ->> 'state'$q$, 'on');
rollback to f;

\echo == messages after the agreement ended: 60 days
savepoint f;
create function pg_temp.ended(d int, s text default 'active') returns void language plpgsql as $$ begin perform pg_temp.pg(); update public.kl_agency_agreements set valid_to = current_date + d, status = s where agent_id = pg_temp.g('A'); end $$;
select pg_temp.t('aadm', 'a message while it runs', $q$select portal_new_thread(null, 'Before the end', 'Hello')$q$);
select pg_temp.ended(-60) \g /dev/null
select pg_temp.v('aadm', 'day 60', $q$select concat_ws('|', a ->> 'state', (a ->> 'until')::date - current_date) from kl_agent_access() a$q$, 'late|0');
select pg_temp.t('aadm', 'writes on day 60', $q$select portal_new_thread(null, 'After the end', 'Hello')$q$);
select pg_temp.v('aadm', 'reads what was written', $q$select count(*) from portal_threads_list() where topic in ('Before the end', 'After the end')$q$, '2');
select pg_temp.v('aadm', 'but no booking', 'select pg_temp.mine()', '-');
select pg_temp.ended(-61) \g /dev/null
select pg_temp.v('aadm', 'day 61', $q$select concat_ws('|', a ->> 'state', a ->> 'until') from kl_agent_access() a$q$, 'closed');
select pg_temp.t('aadm', 'writes on day 61', $q$select portal_new_thread(null, 'Too late', 'Hello')$q$, 'Portal logins only');
select pg_temp.v('aadm', 'reads on day 61', 'select count(*) from portal_threads_list()', '0');
select pg_temp.ended(5, 'terminated') \g /dev/null
select pg_temp.v('aadm', 'ended for a later day: open until then', $q$select concat_ws('|', a ->> 'state', a ->> 'until', pg_temp.mine() <> '-') from kl_agent_access() a$q$, 'on|t');
select pg_temp.v('cust', 'a customer is not asked', 'select kl_agent_access()::text', null);
rollback to f;

\echo == messages and the activity record
select pg_temp.t('aadm', 'a message on their booking', $q$select portal_new_thread('ZT-APOD', 'About the vessel', 'Hello')$q$);
select pg_temp.t('aadm', 'on the booking of the other agent', $q$select portal_new_thread('ZT-BPOD', 'About the vessel', 'Hello')$q$, 'not found');
select pg_temp.v('pg', 'the people who answer are told: ' || w, format('select pg_temp.bells(%L, %L)', w, 'Portal message from an agent%'), n) from (values ('admin', '1'), ('seema', '1'), ('plain', '0')) x(w, n);
select pg_temp.t('aadm', 'signs in', $q$select portal_log('Signed in')$q$);
select pg_temp.t('admin', 'staff leave nothing there', $q$select portal_log('Signed in')$q$);
select pg_temp.v('admin', 'the record on the agent''s page', format($q$select string_agg(distinct a ->> 'action', ', ' order by a ->> 'action') from jsonb_array_elements(agent_staff_overview(%L) -> 'activity') a$q$, pg_temp.g('A')), 'Reported a gate move, Sent a message, Signed in');
select pg_temp.v('pg', 'a customer''s record goes on', format($q$with x as (select _portal_note(%L, %L, %L, 'Signed in', null)) select count(*) from x$q$, pg_temp.g('K'), pg_temp.g('P'), pg_temp.g('cust')), '1');

\echo == View as
create function pg_temp.as(p_who text, p_login text, q text) returns text language plpgsql as $$ declare r text; begin
  perform pg_temp.me(p_who); perform set_config('request.headers', json_build_object('x-sd-view-as', pg_temp.acc(p_login))::text, true);
  begin execute q into r; exception when others then r := 'ERROR ' || sqlerrm; end; return r; end $$;
select pg_temp.t(w, 'starts View as', format('select portal_view_as_start(%L)', pg_temp.acc('aadm')), 'Only an Admin') from unnest(array['seema', 'plain', 'badm']) w;
select pg_temp.v('admin', 'starts View as', format('select portal_view_as_start(%L)', pg_temp.acc('aadm')), 'Person aadm');
select pg_temp.v('pg', 'it is written down', format($q$select count(*) from audit_log where action = 'VIEW_AS' and record_id = %L$q$, pg_temp.acc('aadm')), '1');
savepoint a; select case when pg_temp.as('seema', 'aadm', 'select pg_temp.mine()') like 'ERROR Only an Admin%' then 'PASS seema: cannot view as' else 'FAIL seema: view as' end; rollback to a;
savepoint a; select case when pg_temp.as('badm', 'aadm', 'select pg_temp.mine()') like 'ERROR Only an Admin%' then 'PASS badm: cannot view as' else 'FAIL badm: view as' end; rollback to a;
savepoint a; select case when pg_temp.as('admin', 'badm', $q$select concat_ws(' | ', portal_kind(), pg_temp.mine(), pg_temp.boxes(), jsonb_array_length(kl_agent_moves()))$q$) = 'agent | ZT-BPOD POD | 1:empty 2:ZT-BPOD 3:empty 4:ZT-BPOD | 0' then 'PASS admin: sees what agent B sees' else 'FAIL admin: view as B' end; rollback to a;
savepoint a; select case when pg_temp.as('admin', 'aadm', $q$select portal_new_thread(null, 'Hello', 'Hello')$q$) like 'ERROR%read-only%' then 'PASS admin: can only read there' else 'FAIL admin: wrote in view as' end; rollback to a;

\echo == all closed in one press
select pg_temp.t('aadm', 'one more colleague is asked for', $q$select portal_invite('Colleague Two', 'coll2@example.test', 'Viewer')$q$);
select pg_temp.t('seema', 'closes', format('select agent_staff_logins_close(%L)', pg_temp.g('A')), 'Only an Admin');
select pg_temp.v('admin', 'closes', format('select agent_staff_logins_close(%L)', pg_temp.g('A')), '6');
select pg_temp.v('admin', 'nothing waits', format($q$select concat_ws('|', jsonb_array_length(agent_staff_overview(%1$L) -> 'requests'), (select count(*) from agent_staff_logins(%1$L)))$q$, pg_temp.g('A')), '0|0');
select pg_temp.v('aadm', 'the login opens nothing', $q$select concat_ws('|', portal_kind(), pg_temp.mine())$q$, '-');
select pg_temp.t('aadm', 'the boxes', 'select kl_agent_boxes()', 'Portal users only');
rollback;
\echo kl-agent-a-db ok
