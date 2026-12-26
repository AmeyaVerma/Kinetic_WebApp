-- The Kinetic agent portal, SQL 3842 to 3850 (TDR, SOA, bookings with Hold or Release, freight collected, requests), as the real logins on a LOCAL copy with every file up to 3850. Run by kl-agent-db.sh. Made-up people and bookings; rolled back.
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

create function pg_temp.bells(p text, p_like text) returns text language sql as $$ select count(*)::text from notifications n where n.user_id = pg_temp.g(p) and n.title like p_like $$;
-- as the database owner with the triggers asleep: puts a booking in the state a test needs
create function pg_temp.raw(q text) returns void language plpgsql as $$ begin perform pg_temp.pg(); perform set_config('session_replication_role', 'replica', true); execute q; perform set_config('session_replication_role', 'origin', true); end $$;

-- ---------- people. A and B are agents at the same port, O loads in Shanghai, X has no agreement
insert into t select 'K', id from tenants where company_kind = 'kinetic' union all select 'R', id from tenants where company_kind = 'rks';
select pg_temp.id(x) from unnest(array['admin', 'docs', 'answer', 'plain', 'aadm', 'aops', 'aacc', 'agate', 'aview', 'atemp', 'badm', 'oadm', 'xadm', 'cust', 'radm', 'A', 'B', 'O', 'X', 'P', 'P2']) x \g /dev/null
set session_replication_role = replica;
insert into auth.users (id, email, encrypted_password) select id, k || '@example.test', 'pw-' || k from t where k ~ '^[a-z]';
insert into profiles (id, name, email, role, status, tenant_id, active_tenant_id) select u.id, 'Person ' || u.k, u.k || '@example.test', case when u.k in ('admin', 'radm') then 'admin' when u.k in ('docs', 'answer', 'plain') then 'ops' when u.k = 'cust' then 'customer' else 'agent' end, 'Active',
  pg_temp.g(case when u.k = 'radm' then 'R' else 'K' end), case when u.k in ('admin', 'docs', 'answer', 'plain') then pg_temp.g('K') when u.k = 'radm' then pg_temp.g('R') end from t u where u.k ~ '^[a-z]';
insert into memberships (user_id, tenant_id, role) select id, pg_temp.g('K'), case k when 'admin' then 'admin' else 'ops' end from t where k in ('admin', 'docs', 'answer', 'plain') union all select pg_temp.g('radm'), pg_temp.g('R'), 'admin';
insert into access_grants (tenant_id, user_id, key) select distinct pg_temp.g('K'), pg_temp.g(w), z from (values ('docs', 'kb.documents.view'), ('docs', 'kb.documents.use'), ('docs', 'kbookings.nvocc_list.view'), ('answer', 'cust.portal.view'), ('answer', 'kl.portal_requests.use'), ('answer', 'appr.type.portal_hbl_change.use')) x(w, k)
  cross join lateral (select x.k z union all select c.requires from access_catalogue c where c.key = x.k and c.requires is not null) y;
insert into parties (id, tenant_id, code, legal_name, display_name, status) values (pg_temp.g('P'), pg_temp.g('K'), 'TPA', 'Alpha Test Co', 'Alpha Test Co', 'Active'), (pg_temp.g('P2'), pg_temp.g('K'), 'TPB', 'Sleeping Test Co', 'Sleeping Test Co', 'Inactive');
insert into agents (id, tenant_id, name, status, ports_covered, email) values (pg_temp.g('A'), pg_temp.g('K'), 'Demo Agent One', 'Active', '{Jebel Ali}', 'office@one.example.test'), (pg_temp.g('B'), pg_temp.g('K'), 'Demo Agent Two', 'Active', '{Jebel Ali}', null),
  (pg_temp.g('O'), pg_temp.g('K'), 'Demo Agent Three', 'Active', '{Shanghai}', null), (pg_temp.g('X'), pg_temp.g('K'), 'Demo Agent Four', 'Active', '{Jebel Ali}', null);
insert into kl_agency_agreements (tenant_id, ref, agent_id, port, status, valid_from, valid_to) select pg_temp.g('K'), 'ZT-AG-' || a, pg_temp.g(a), p, 'active', current_date - 100, current_date + u from (values ('A', 'Jebel Ali', 100), ('B', 'Jebel Ali', 100), ('O', 'Shanghai', 100), ('X', 'Jebel Ali', -70)) x(a, p, u);
insert into portal_accounts (user_id, tenant_id, kind, party_id, agent_id, portal_role) select pg_temp.g(u), pg_temp.g('K'), 'agent', null, pg_temp.g(a), r from (values ('aadm', 'A', 'Admin'), ('aops', 'A', 'Operations'), ('aacc', 'A', 'Accounts'), ('agate', 'A', 'Gate moves'), ('aview', 'A', 'Viewer'), ('atemp', 'A', 'Admin'),
  ('badm', 'B', 'Admin'), ('oadm', 'O', 'Admin'), ('xadm', 'X', 'Admin')) x(u, a, r) union all select pg_temp.g('cust'), pg_temp.g('K'), 'customer', pg_temp.g('P'), null, 'Admin';
insert into portal_temp_passwords (user_id, stamp) select id, md5(encrypted_password) from auth.users where id = pg_temp.g('atemp');
insert into data_use_acceptances (tenant_id, user_id, version) values (pg_temp.g('R'), pg_temp.g('radm'), 'v1');
delete from company_email_settings where tenant_id = pg_temp.g('K');

-- ---------- bookings. One ship from Mundra: a1 and a2 for agent A, b1 for B, n1 without an agent, i1 to Nhava Sheva from Shanghai, ic an import at Chennai where A is the POD agent, late sails next week
select pg_temp.id(x) from unnest(array['a1', 'a2', 'b1', 'n1', 'i1', 'ic', 'late', 'canc', 'tst', 'old', 'l_a1', 'l_a2x', 'l_a2y', 'l_b1', 'l_i1', 'l_ic', 'l_mbl', 'c1', 'c2', 'c3', 'c4', 'c5']) x \g /dev/null
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, freight_terms, workflow_status, booking_party_id, booking_party_name, container_type, container_qty, booking_date, mbl_no, origin_agent_id, pod_agent_id, vessel_name, voyage_no, etd, eta, shipped_on_board, shipper, consignee, shipping_line, is_test, cancelled, created_at)
select pg_temp.g(k), pg_temp.g('K'), 'ZG-' || upper(k), 'nvocc', d, pol, pod, f, 'Booked', pg_temp.g('P')::text, 'Alpha Test Co', '20GP', 1, current_date - 20, 'MBLSECRET', pg_temp.g(o)::text, pg_temp.g(p), v, w, now() + s * interval '1 day', now() + (s + 8) * interval '1 day', case when s < 0 then current_date + s end, 'Alpha Shipper', 'Consignee of ' || k, 'Line Secret', k = 'tst', k = 'canc', now() - interval '20 days'
  from (values ('a1', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'A', 'TEST SHIP', '001E', -5), ('a2', 'Export', 'Mundra', 'JEBEL ALI', 'Prepaid', null, 'A', 'Test  Ship', '001e', -4), ('b1', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'B', 'TEST SHIP', '001E', -5),
    ('n1', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, null, 'TEST SHIP', '001E', -5), ('i1', 'Import', 'SHANGHAI', 'NHAVA SHEVA', 'Prepaid', 'O', null, 'OTHER SHIP', '9W', -12), ('ic', 'Import', 'SOHAR', 'CHENNAI', 'Prepaid', null, 'A', 'THIRD SHIP', '7', -9),
    ('late', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'A', 'NEXT SHIP', '002E', 6), ('canc', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'A', 'TEST SHIP', '001E', -5), ('tst', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'A', 'TEST SHIP', '001E', -5),
    ('old', 'Export', 'MUNDRA', 'JEBEL ALI', 'Collect', null, 'A', 'TEST SHIP', '001E', -300)) x(k, d, pol, pod, f, o, p, v, w, s);
insert into containers (id, tenant_id, container_no, size, container_type) select pg_temp.g('c' || n), pg_temp.g('K'), 'TESU300000' || n, case when n = 4 then '40' else '20' end, case when n = 4 then 'HC' else 'GP' end from generate_series(1, 5) n;
insert into booking_containers (tenant_id, booking_id, container_id, size_group, seal_no) select pg_temp.g('K'), pg_temp.g(b), pg_temp.g(c), s, 'SEAL' || c from (values ('a1', 'c1', '20GP'), ('a1', 'c2', '20GP'), ('a2', 'c3', '20GP'), ('a2', 'c4', '40HC'), ('b1', 'c5', '20GP')) x(b, c, s);
insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) select pg_temp.g('K'), pg_temp.g(c), e, now() - d * interval '1 day', pg_temp.g(b), 'staff' from (values ('c1', 'load', 5, 'a1'), ('c1', 'discharge', 2, 'a1'), ('c1', 'gate_in_depot', 1, 'b1')) x(c, e, d, b);
insert into bls (id, tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number) select pg_temp.g(k), pg_temp.g('K'), pg_temp.g(b), r, y, s, 'Draft', n from (values ('l_a1', 'a1', 'House', 'Original', 'Issued', 'KLZG0000001'), ('l_a2x', 'a2', 'House', 'Seaway', 'Issued', 'KLZG0000002'), ('l_a2y', 'a2', 'House', 'Original', 'Draft', 'KLZG0000003'),
    ('l_b1', 'b1', 'House', 'Original', 'Issued', 'KLZG0000004'), ('l_i1', 'i1', 'House', 'Original', 'Issued', 'KLZG0000005'), ('l_ic', 'ic', 'House', 'Original', 'Issued', 'KLZG0000006'), ('l_mbl', 'a1', 'Master', 'Original', 'Issued', 'MBLSECRET')) x(k, b, r, y, s, n);
insert into bl_containers (bl_id, booking_id, role, container_no) values (pg_temp.g('l_a2x'), pg_temp.g('a2'), 'House', 'TESU3000003'), (pg_temp.g('l_a2y'), pg_temp.g('a2'), 'House', 'TESU3000004');
set session_replication_role = origin;
-- live, a login may name these tables and the row rules keep them empty; a local copy may lack the grant
grant select on ff_shipments, booking_documents, bookings, containers, kl_gate_eirs to authenticated;
grant insert, select on booking_requests, storage.objects to authenticated;
create function pg_temp.up(p_name text, p_meta jsonb default null) returns text language plpgsql as $$ begin insert into storage.objects (bucket_id, name, metadata) values ('ff-doc-files', p_name, p_meta); return p_name; end $$;

\echo == which bookings, in which words
select pg_temp.v(w, 'their bookings', $q$select coalesce(string_agg(x ->> 'ref' || ' ' || (x ->> 'end'), ' ' order by x ->> 'ref'), 'none') from jsonb_array_elements(kl_agent_bookings()) x$q$, r)
  from (values ('aadm', 'ZG-A1 POD ZG-A2 POD ZG-CANC POD ZG-IC POD ZG-LATE POD ZG-OLD POD'), ('aview', 'ZG-A1 POD ZG-A2 POD ZG-CANC POD ZG-IC POD ZG-LATE POD ZG-OLD POD'), ('badm', 'ZG-B1 POD'), ('oadm', 'ZG-I1 POL')) x(w, r);
select pg_temp.v('aadm', 'newest sailing first', $q$select string_agg(x.j ->> 'ref', ' ' order by x.n) from jsonb_array_elements(kl_agent_bookings()) with ordinality x(j, n) where x.n <= 2$q$, 'ZG-LATE ZG-A2');
select pg_temp.v('aadm', 'one booking', $q$select concat_ws('|', x ->> 'pol', x ->> 'pod', x ->> 'vessel', x ->> 'voyage', x ->> 'status', x ->> 'on_hold', x ->> 'bl_numbers', x ->> 'boxes', x ->> 'box_text', x ->> 'closed') from jsonb_array_elements(kl_agent_bookings()) x where x ->> 'ref' = 'ZG-A1'$q$, 'MUNDRA|JEBEL ALI|TEST SHIP|001E|Arrived|false|["KLZG0000001"]|2|2X20GP|false');
select pg_temp.v('aadm', 'a BL that is not issued has no number', $q$select x ->> 'bl_numbers' from jsonb_array_elements(kl_agent_bookings()) x where x ->> 'ref' = 'ZG-A2'$q$, '["KLZG0000002"]');
select pg_temp.v('aadm', 'cancelled says so', $q$select concat_ws('|', x ->> 'status', x ->> 'release', x ->> 'collect') from jsonb_array_elements(kl_agent_bookings()) x where x ->> 'ref' = 'ZG-CANC'$q$, 'Cancelled|Hold');
select pg_temp.v('aadm', 'the booking page', $q$select concat_ws('|', j ->> 'shipper', j ->> 'consignee', j -> 'containers' -> 0 ->> 'no', j -> 'containers' -> 0 ->> 'seal', jsonb_array_length(j -> 'containers'), jsonb_array_length(j -> 'docs')) from kl_agent_booking(' ZG-A1 ') j$q$, 'Alpha Shipper|Consignee of a1|TESU3000001|SEALc1|2|0');
select pg_temp.v('aadm', 'a box that went to another agent''s booking: only its moves on this one', $q$select concat_ws('|', j -> 'containers' -> 0 ->> 'state', j -> 'containers' -> 0 ->> 'last_move', kl_local_date((j -> 'containers' -> 0 ->> 'last_at')::timestamptz) = kl_local_date(now() - interval '2 days')) from kl_agent_booking('ZG-A1') j$q$, 'Discharged|Discharged at the port|t');
select pg_temp.v(w, r || ' does not open', format('select coalesce(kl_agent_booking(%L)::text, %L)', r, 'nothing'), 'nothing') from (values ('aadm', 'ZG-B1'), ('aadm', 'ZG-N1'), ('aadm', 'ZG-I1'), ('aadm', 'ZG-TST'), ('badm', 'ZG-A1'), ('oadm', 'ZG-A1'), ('aadm', ''), ('aadm', 'nonsense')) x(w, r);
select pg_temp.v(w, 'nothing secret in any answer', $q$select (concat(kl_agent_bookings(), (select jsonb_agg(kl_agent_booking(x ->> 'ref')) from jsonb_array_elements(kl_agent_bookings()) x)) ~* '(MBLSECRET|Line Secret|Alpha Test Co|Demo Agent|"[a-z_]*(rate|sell|buy|profit|cost|mbl|reason|agent)[a-z_]*")')::text$q$, 'false') from unnest(array['aadm', 'badm', 'oadm']) w;
select pg_temp.t(w, f, 'select ' || f, case w when 'xadm' then 'agreement with us is not active' else 'logins of an agent' end) from unnest(array['atemp', 'xadm', 'cust', 'admin', 'docs', 'radm']) w, unnest(array['kl_agent_bookings()', $q$kl_agent_booking('ZG-A1')$q$, 'kl_agent_tdrs()', 'kl_agent_soas()', 'kl_agent_requests()', $q$kl_agent_collect('ZG-A1', 100, 'USD', current_date)$q$]) f;
select pg_temp.t('aadm', f, 'select ' || f, 'permission denied') from unnest(array['_kl_agent_release(null)', '_kl_collect_end(null)', '_kl_agent_booking_rows()', '_kl_agent_docs()', '_kl_tdr_calls(null, null)', '_kl_agent_need()', '_kl_agent_doc_file(null)']) f;
select pg_temp.t('aadm', 'the table ' || f, 'select count(*) from ' || f, 'permission denied') from unnest(array['kl_tdrs', 'kl_tdr_docs', 'kl_agent_soa_files']) f;

\echo == rule 7: Hold, Release, or Release against the original
create function pg_temp.rel(p text) returns text language sql as $$ select format('select kl_agent_booking(%L) ->> %L', p, 'release') $$;
create function pg_temp.st(p_what text, p_ref text, p_want text) returns text language sql as $$ select pg_temp.v('aadm', p_what, pg_temp.rel(p_ref), p_want) $$;
select pg_temp.st('nothing is paid', 'ZG-A1', 'Hold');
select pg_temp.v('oadm', 'at the load port there is no sign', pg_temp.rel('ZG-I1'), null);
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) select %L, x, %L, %L, %L, %L from unnest(array[%L, %L]::uuid[]) x', pg_temp.g('K'), 'made up', 'test', 'BL', '{local}', pg_temp.g('a1'), pg_temp.g('b1'))) \g /dev/null
select pg_temp.st('the freight that this agent collects is open', 'ZG-A1', 'Hold');
savepoint s;
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (%L, %L, %L, %L, %L, null)', pg_temp.g('K'), pg_temp.g('a1'), 'made up', 'test', 'BL')) \g /dev/null
select pg_temp.st('an Admin passed the money: the original is out', 'ZG-A1', 'Original');
select pg_temp.raw(format('insert into kl_bl_surrenders (bl_id, tenant_id, booking_id, obl_returned_at) values (%L, %L, %L, now())', pg_temp.g('l_a1'), pg_temp.g('K'), pg_temp.g('a1'))) \g /dev/null
select pg_temp.st('the original is back with us', 'ZG-A1', 'Release');
select pg_temp.raw(format('update bookings set workflow_status = %L, hold_reason = %L where id = %L', 'Hold', 'Payment pending: they owe 5000', pg_temp.g('a1'))) \g /dev/null
select pg_temp.st('the booking is on hold', 'ZG-A1', 'Hold');
select pg_temp.v('aadm', 'in outside words, never why', $q$select concat_ws('|', j ->> 'status', j ->> 'on_hold', j::text ~* '(owe|5000|payment)') from kl_agent_booking('ZG-A1') j$q$, 'On hold|true|f');
select pg_temp.raw(format('update bookings set workflow_status = %L, hold_reason = null where id = %L', 'Booked', pg_temp.g('a1'))) \g /dev/null
select pg_temp.raw(format('insert into bl_amendments (tenant_id, bl_id, booking_id, status, reason, changes) values (%L, %L, %L, %L, %L, %L)', pg_temp.g('K'), pg_temp.g('l_a1'), pg_temp.g('a1'), 'Approved', 'new consignee', '{}')) \g /dev/null
select pg_temp.st('the BL is being amended', 'ZG-A1', 'Hold');
rollback to s; savepoint s;
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (%L, %L, %L, %L, %L, null)', pg_temp.g('K'), pg_temp.g('a1'), 'made up', 'test', 'BL')) \g /dev/null
select pg_temp.raw(format('update bls set bl_type = %L where id = %L', ty, pg_temp.g('l_a1'))), pg_temp.st(ty || ' BL', 'ZG-A1', 'Release') from unnest(array['Surrender', 'Seaway', 'Express']) ty;
select pg_temp.raw(format('update bls set status = %L where id = %L', 'Draft', pg_temp.g('l_a1'))) \g /dev/null
select pg_temp.st('the BL is not issued', 'ZG-A1', 'Hold');
select pg_temp.raw(format('update bls set status = %L where id = %L', 'Cancelled', pg_temp.g('l_a1'))) \g /dev/null
select pg_temp.st('there is no BL', 'ZG-A1', 'Hold');
rollback to s; savepoint s;
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) select %L, x, %L, %L, w, null from unnest(array[%L, %L]::uuid[]) x, unnest(array[%L, %L]) w', pg_temp.g('K'), 'made up', 'test', pg_temp.g('a2'), pg_temp.g('ic'), 'BL', 'DO')) \g /dev/null
select pg_temp.st('one of two BLs is still a draft', 'ZG-A2', 'Hold');
select pg_temp.raw(format('update bls set status = %L where id = %L', 'Issued', pg_temp.g('l_a2y'))) \g /dev/null
select pg_temp.st('a seaway and an original', 'ZG-A2', 'Original');
select pg_temp.st('an import waits for the line''s DO', 'ZG-IC', 'Hold');
select pg_temp.raw(format('insert into kl_do_checks (booking_id, tenant_id, line_do_received_at) values (%L, %L, now())', pg_temp.g('ic'), pg_temp.g('K'))) \g /dev/null
select pg_temp.st('then for its original', 'ZG-IC', 'Original');
select pg_temp.raw(format('update kl_do_checks set hbl_surrendered_at = now() where booking_id = %L', pg_temp.g('ic'))) \g /dev/null
select pg_temp.st('an import with every paper here', 'ZG-IC', 'Release');
select pg_temp.raw(format('delete from release_overrides where booking_id = %L and what = %L', pg_temp.g('ic'), 'DO')) \g /dev/null
select pg_temp.st('a pass for the BL is no pass for the DO', 'ZG-IC', 'Hold');
rollback to s;

\echo == rule 8: the agent collected the freight
create function pg_temp.col(p_ref text, p_amount text default '1250.50', p_cur text default 'usd', p_on date default current_date - 1, p_note text default null) returns text language sql as $$ select format('select kl_agent_collect(%L, %L, %L, %L, %L)', p_ref, p_amount, p_cur, p_on, p_note) $$;
create function pg_temp.c(p_ref text) returns text language sql as $$ select format('select coalesce(kl_agent_booking(%L) ->> %L, %L)', p_ref, 'collect', 'none') $$;
select pg_temp.v('aadm', 'to collect: an export on Collect', $q$select kl_agent_booking('ZG-A1') -> 'collect' ->> 'state'$q$, 'To collect');
select pg_temp.v('oadm', 'to collect: an import on Prepaid, at the load port', $q$select kl_agent_booking('ZG-I1') -> 'collect' ->> 'state'$q$, 'To collect');
select pg_temp.v('aadm', 'a prepaid export is ours to bill', $q$select kl_agent_booking('ZG-A2') ->> 'collect'$q$, null);
select pg_temp.v('aadm', 'a prepaid import is not for the agent at the POD', $q$select kl_agent_booking('ZG-IC') ->> 'collect'$q$, null);
select pg_temp.t(w, n, q, x) from (values ('aview', 'a view-only login', pg_temp.col('ZG-A1'), 'Your login cannot'), ('agate', 'a gate login', pg_temp.col('ZG-A1'), 'Your login cannot'), ('badm', 'another agent', pg_temp.col('ZG-A1'), 'not found'), ('aadm', 'a booking of nobody', pg_temp.col('ZG-N1'), 'not found'),
  ('aadm', 'freight that we bill', pg_temp.col('ZG-A2'), 'You do not collect'), ('aadm', 'an import at the POD', pg_temp.col('ZG-IC'), 'You do not collect'), ('aadm', 'a cancelled booking', pg_temp.col('ZG-CANC'), 'You do not collect'), ('aadm', 'nothing', pg_temp.col('ZG-A1', '0'), 'Type the amount'), ('aadm', 'less than nothing', pg_temp.col('ZG-A1', '-5'), 'Type the amount'),
  ('aadm', 'no number', pg_temp.col('ZG-A1', 'NaN'), 'Type the amount'), ('aadm', 'three decimals', pg_temp.col('ZG-A1', '10.123'), 'two decimals'), ('aadm', 'no currency', pg_temp.col('ZG-A1', '10', ''), 'Choose the currency'), ('aadm', 'next week', pg_temp.col('ZG-A1', '10', 'USD', current_date + 7), 'cannot be in the future'), ('aadm', 'no day', pg_temp.col('ZG-A1', '10', 'USD', null), 'Give the day')) x(w, n, q, x);
select pg_temp.t('aops', 'marks it, with the amount', pg_temp.col('ZG-A1', p_note => 'By bank'));
select pg_temp.v('aadm', 'it counts at once', pg_temp.rel('ZG-A1'), 'Original');
select pg_temp.v('aacc', 'and reads collected', pg_temp.c('ZG-A1'), jsonb_build_object('state', 'Collected', 'on', current_date - 1, 'amount', 1250.50, 'currency', 'USD')::text);
select pg_temp.v('aview', 'amounts are for Admin and Accounts logins', $q$select concat_ws('|', j ->> 'state', j ->> 'on' is not null, j ->> 'amount') from (select kl_agent_booking('ZG-A1') -> 'collect' j) x$q$, 'Collected|t');
select pg_temp.t('aadm', 'twice', pg_temp.col('ZG-A1'), 'already');
select pg_temp.v('pg', 'the people who answer agents hear of it, others do not', $q$select concat(pg_temp.bells('admin', 'Freight collected: ZG-A1'), pg_temp.bells('answer', 'Freight collected: ZG-A1'), pg_temp.bells('plain', 'Freight%'), pg_temp.bells('badm', '%'))$q$, '1100');
select pg_temp.v('docs', 'staff see the amount and that the agent sent it', format($q$select concat_ws('|', j ->> 'amount', j ->> 'currency', j ->> 'by_agent', j ->> 'agent', j ->> 'by', j ->> 'may_undo', j ->> 'note') from jsonb_array_elements(kl_agent_collection_list(%L, null)) j$q$, pg_temp.g('a1')), '1250.50|USD|true|Demo Agent One|Person aops|false|By bank');
select pg_temp.t('docs', 'marking it a second time', format('select kl_agent_collected(%L, null, current_date)', pg_temp.g('a1')), 'already marked');
create function pg_temp.colid() returns uuid language sql security definer as $$ select id from public.kl_agent_collections where booking_id = pg_temp.g('a1') and undone_at is null $$;
select pg_temp.t('aops', 'the agent takes it back', $q$select kl_agent_collected_undo(pg_temp.colid(), 'a mistake')$q$, 'Only Person aops');
select pg_temp.t('admin', 'an Admin takes it back', $q$select kl_agent_collected_undo(pg_temp.colid(), 'not received')$q$);
select pg_temp.st('then it waits again', 'ZG-A1', 'Hold');
select pg_temp.v('aadm', 'and can be marked again', $q$select kl_agent_booking('ZG-A1') -> 'collect' ->> 'state'$q$, 'To collect');
select pg_temp.t('aacc', 'an Accounts login marks it', pg_temp.col('ZG-A1', '99'));
select pg_temp.t('oadm', 'the load port agent marks an import', pg_temp.col('ZG-I1', '700', 'EUR'));

\echo == rule 6: the TDR
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (%L, %L, %L, %L, %L, null)', pg_temp.g('K'), pg_temp.g('a2'), 'made up', 'test', 'BL')) \g /dev/null
select pg_temp.t(w, 'the list', 'select kl_tdr_list(null)', 'do not have access') from unnest(array['plain', 'aadm', 'cust']) w;
create function pg_temp.call(p_agent text) returns jsonb language sql security definer set search_path = public, pg_temp as $$ select jsonb_build_object('vessel', 'TEST SHIP', 'voyage', '001E', 'pol', 'MUNDRA', 'agent', pg_temp.g(p_agent)) $$;
select pg_temp.v('docs', 'one line per ship, load port and POD agent; not ours, not cancelled, not a test, not before it sails', $q$select string_agg(concat_ws('/', x ->> 'vessel', x ->> 'pol', coalesce(x ->> 'agent', '-'), jsonb_array_length(x -> 'bls')), ' ' order by x ->> 'vessel', x ->> 'agent') from jsonb_array_elements(kl_tdr_list(null)) x where x -> 'bls' -> 0 ->> 'ref' like 'ZG-%'$q$,
  'TEST SHIP/MUNDRA/Demo Agent One/3 TEST SHIP/MUNDRA/Demo Agent Two/1 TEST SHIP/MUNDRA/-/1 THIRD SHIP/SOHAR/Demo Agent One/1');
create function pg_temp.lst(p_agent text) returns jsonb language sql as $$ select x from jsonb_array_elements(kl_tdr_list(current_date - 30)) x where x -> 'key' = pg_temp.call(p_agent) $$;
select pg_temp.v('docs', 'BLs and containers per BL, by the split where there is one', $q$select string_agg(concat_ws(' ', b ->> 'ref', b ->> 'bl_no', b ->> 'bl_status', b ->> 'boxes', b ->> 'box_text'), '; ' order by b ->> 'bl_no') from jsonb_array_elements(pg_temp.lst('A') -> 'bls') b$q$, 'ZG-A1 KLZG0000001 Issued 2 2X20GP; ZG-A2 KLZG0000002 Issued 1 1X20GP; ZG-A2 KLZG0000003 Draft 1 1X40HC');
select pg_temp.v('docs', 'sailed, mail, not sent yet', $q$select concat_ws('|', current_date - (j ->> 'sailed_on')::date, j ->> 'email', j ->> 'pod', j ->> 'sent', j ->> 'changed') from (select pg_temp.lst('A') j) x$q$, '5|office@one.example.test|JEBEL ALI|false');
create function pg_temp.tdr(p_id text, p_agent text, p_bls text[], p_mail text default null, p_up boolean default true, p_tdr boolean default true) returns text language plpgsql as $$
declare d text; docs jsonb := '[]'; b text; p text; begin
  if not exists (select 1 from t where k = p_id) then perform pg_temp.id(p_id); end if;
  d := pg_temp.g('K') || '/agent-tdr/' || pg_temp.g(p_id) || '/';
  foreach b in array (case when p_tdr then array['tdr'] else '{}' end || p_bls) loop
    p := d || coalesce(pg_temp.g(b)::text, b) || '.pdf';
    if p_up and not exists (select 1 from storage.objects where name = p) then insert into storage.objects (bucket_id, name) values ('ff-doc-files', p); end if;
    docs := docs || jsonb_build_array(jsonb_build_object('bl_id', pg_temp.g(b), 'path', p, 'file_name', coalesce(b, 'tdr') || '.pdf'));
  end loop;
  return format('select kl_tdr_send(%L, %L, %L, %L)', pg_temp.g(p_id), pg_temp.call(p_agent), docs, p_mail); end $$;
select pg_temp.t(w, 'sends a TDR', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x}'), 'do not have access') from unnest(array['plain', 'answer', 'aadm', 'cust']) w;
select pg_temp.t('docs', n, q, x) from (values ('no TDR file', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x}', p_tdr => false), 'TDR file is missing'), ('files that are not there', pg_temp.tdr('t9', 'A', '{l_a1,l_a2x}', p_up => false), 'did not finish uploading'), ('a BL copy is missing', pg_temp.tdr('t0', 'A', '{l_a1}'), 'copy of KLZG0000002 is missing'),
  ('a BL that is not issued', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x,l_a2y}'), 'not issued yet'), ('the BL of another agent', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x,l_b1}'), 'does not belong'), ('the MBL', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x,l_mbl}'), 'does not belong'), ('a wrong address', pg_temp.tdr('t0', 'A', '{l_a1,l_a2x}', 'nobody'), 'not an email'),
  ('a booking without an agent', replace(pg_temp.tdr('t0', 'A', '{}'), pg_temp.call('A')::text, pg_temp.call('nobody')::text), 'POD agent')) x(n, q, x);
select pg_temp.v('aadm', 'nothing on the portal before Send', 'select kl_agent_tdrs()::text', '[]');
\echo == the copy of a BL waits for payment, the TDR does not
savepoint h;
select pg_temp.raw(format('delete from release_overrides where booking_id = %L', pg_temp.g('a2'))) \g /dev/null
create function pg_temp.held() returns text language sql as $$ select string_agg(b ->> 'bl_no', ' ') from jsonb_array_elements(pg_temp.lst('A') -> 'bls') b where (b ->> 'held')::boolean $$;
select pg_temp.v('docs', 'the list says which copy waits; freight the agent collects does not hold it, nor a BL that is not issued', 'select pg_temp.held()', 'KLZG0000002');
select pg_temp.t('docs', 'with its copy', pg_temp.tdr('h1', 'A', '{l_a1,l_a2x}'), 'copy of KLZG0000002 waits for payment');
select pg_temp.t('docs', 'without it', pg_temp.tdr('h1', 'A', '{l_a1}'));
select pg_temp.v('aadm', 'the agent reads that it follows, not why', $q$select string_agg(concat_ws(' ', coalesce(r ->> 'bl_no', '-'), r ->> 'follows', r ->> 'doc_id' is not null), '; ' order by r ->> 'bl_no') || ' ' || (kl_agent_tdrs()::text ~* '(held|paid|payment|invoice)')::text from jsonb_array_elements(kl_agent_tdrs() -> 0 -> 'rows') r$q$, 'KLZG0000001 false t; KLZG0000002 true f; - false f false');
select pg_temp.v('pg', 'the notice too', $q$select bool_and(body like '%with the BL copies. The BL copy of KLZG0000002 follows.')::text from notifications where title = 'TDR for TEST SHIP 001E'$q$, 'true');
select pg_temp.v('docs', 'nothing changed yet', $q$select concat_ws('|', j ->> 'changed', j ->> 'paid_since') from (select pg_temp.lst('A') j) x$q$, 'false');
select pg_temp.raw(format('insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (%L, %L, %L, %L, %L, null)', pg_temp.g('K'), pg_temp.g('a2'), 'made up', 'test', 'BL')) \g /dev/null
select pg_temp.v('docs', 'free to go: back in the list, by its number', $q$select concat_ws('|', j ->> 'changed', j ->> 'paid_since', pg_temp.held()) from (select pg_temp.lst('A') j) x$q$, 'true|KLZG0000002');
select pg_temp.t('docs', 'now the copy has to go', pg_temp.tdr('h2', 'A', '{l_a1}'), 'copy of KLZG0000002 is missing');
select pg_temp.t('docs', 'the new version with it', pg_temp.tdr('h2', 'A', '{l_a1,l_a2x}'));
select pg_temp.v('aadm', 'the agent has it', format('select count(*) from kl_agent_doc_file(%L)', (select id from kl_tdr_docs where tdr_id = pg_temp.g('h2') and bl_id = pg_temp.g('l_a2x'))), '1');
rollback to h;
select pg_temp.v('docs', 'Send', pg_temp.tdr('t1', 'A', '{l_a1,l_a2x}'), jsonb_build_object('id', pg_temp.g('t1'), 'version', 1, 'mail', 'not sent', 'mail_to', 'office@one.example.test')::text);
select pg_temp.t('docs', 'the same again', pg_temp.tdr('t1', 'A', '{l_a1,l_a2x}'), 'sent already');
select pg_temp.t('docs', 'the TDR of the other agent', pg_temp.tdr('t2', 'B', '{l_b1}'));
select pg_temp.v('aadm', 'on the portal', $q$select concat_ws('|', jsonb_array_length(j), j -> 0 ->> 'vessel', j -> 0 ->> 'voyage', j -> 0 ->> 'version', j -> 0 ->> 'bls', j -> 0 ->> 'boxes', j -> 0 ->> 'doc_id' is not null, jsonb_array_length(j -> 0 -> 'rows')) from kl_agent_tdrs() j$q$, '1|TEST SHIP|001E|1|3|4|t|3');
select pg_temp.v('aadm', 'its lines', $q$select string_agg(concat_ws(' ', r ->> 'ref', coalesce(r ->> 'bl_no', '-'), r ->> 'box_text', r ->> 'doc_id' is not null), '; ' order by r ->> 'ref', r ->> 'box_text') from jsonb_array_elements(kl_agent_tdrs() -> 0 -> 'rows') r$q$, 'ZG-A1 KLZG0000001 2X20GP t; ZG-A2 KLZG0000002 1X20GP t; ZG-A2 - 1X40HC f');
select pg_temp.v('badm', 'the other agent sees only theirs', $q$select concat_ws('|', jsonb_array_length(j), j::text ~ 'ZG-A') from kl_agent_tdrs() j$q$, '1|f');
select pg_temp.v('oadm', 'a third sees none', 'select kl_agent_tdrs()::text', '[]');
select pg_temp.v('aadm', 'with the booking', $q$select string_agg(d ->> 'kind', ' ' order by d ->> 'kind') from jsonb_array_elements(kl_agent_booking('ZG-A1') -> 'docs') d$q$, 'BL TDR');
create function pg_temp.doc(p_tdr text, p_bl text) returns uuid language sql security definer set search_path = public, pg_temp as $$ select id from kl_tdr_docs where tdr_id = pg_temp.g(p_tdr) and bl_id is not distinct from pg_temp.g(p_bl) $$;
select pg_temp.v(w, n, format('select count(*) from kl_agent_doc_file(%L)', pg_temp.doc(a, b)), x) from (values ('aadm', 'opens the TDR', 't1', null, '1'), ('aview', 'every login opens a BL copy', 't1', 'l_a1', '1'), ('badm', 'not the TDR of the other', 't1', null, '0'), ('badm', 'not a BL of the other', 't1', 'l_a1', '0'), ('cust', 'nor a customer', 't1', 'l_a1', '0'), ('atemp', 'nor before the password is changed', 't1', 'l_a1', '0'), ('xadm', 'nor without an agreement', 't1', 'l_a1', '0'), ('docs', 'nor staff this way', 't1', 'l_a1', '0')) x(w, n, a, b, x);
select pg_temp.v('pg', 'every login of the office is told, nobody else', $q$select concat(pg_temp.bells('aadm', 'TDR for TEST SHIP 001E'), pg_temp.bells('aview', 'TDR for%'), pg_temp.bells('oadm', 'TDR%'), (select string_agg(distinct link, '') from notifications where title like 'TDR for TEST SHIP%'))$q$, '110/agent/tdr');
select pg_temp.t('agate', 'a gate login: ' || f, 'select ' || f, 'gate moves only') from unnest(array['kl_agent_tdrs()', 'kl_agent_requests()']) f;
select pg_temp.v('agate', 'a gate login: no paper with the booking, and none by its number', format($q$select jsonb_array_length(kl_agent_booking('ZG-A1') -> 'docs') + (select count(*) from kl_agent_doc_file(%L)) + (select count(*) from kl_agent_doc_file(%L))$q$, pg_temp.doc('t1', null), pg_temp.doc('t1', 'l_a1')), '0');
select pg_temp.v('docs', 'the list says sent', $q$select concat_ws('|', j -> 'sent' ->> 'version', j -> 'sent' ->> 'by', j ->> 'changed') from (select pg_temp.lst('A') j) x$q$, '1|Person docs|false');
savepoint s;
select pg_temp.raw(format('update bls set status = %L where id = %L', 'Issued', pg_temp.g('l_a2y'))) \g /dev/null
select pg_temp.v('docs', 'a BL issued since: changed', $q$select pg_temp.lst('A') ->> 'changed'$q$, 'true');
select pg_temp.v('aadm', 'the agent still sees what was sent', $q$select kl_agent_tdrs() -> 0 ->> 'version'$q$, '1');
select pg_temp.t('docs', 'the new version', pg_temp.tdr('t3', 'A', '{l_a1,l_a2x,l_a2y}'));
select pg_temp.v('aadm', 'takes the place of the old one', $q$select concat_ws('|', jsonb_array_length(j), j -> 0 ->> 'version') from kl_agent_tdrs() j$q$, '1|2');
select pg_temp.v('aadm', 'whose files are gone', format('select count(*) from kl_agent_doc_file(%L)', pg_temp.doc('t1', 'l_a1')), '0');
select pg_temp.raw(format('update bls set status = %L where id = %L', 'Cancelled', pg_temp.g('l_a1'))) \g /dev/null
select pg_temp.v('aadm', 'a cancelled BL has no copy', format('select count(*) from kl_agent_doc_file(%L)', pg_temp.doc('t3', 'l_a1')), '0');
select pg_temp.raw(format('insert into bl_amendments (tenant_id, bl_id, booking_id, status, reason, changes) values (%L, %L, %L, %L, %L, %L)', pg_temp.g('K'), pg_temp.g('l_a2x'), pg_temp.g('a2'), 'Approved', 'new consignee', '{}')) \g /dev/null
select pg_temp.v('aadm', 'nor a BL that is being amended', format('select count(*) from kl_agent_doc_file(%L)', pg_temp.doc('t3', 'l_a2x')), '0');
select pg_temp.t('docs', 'a BL that is being amended', pg_temp.tdr('t4', 'A', '{l_a2x,l_a2y}'), 'being amended');
select pg_temp.v('docs', 'the list says which one', $q$select string_agg(r ->> 'bl_no', ' ') from jsonb_array_elements(pg_temp.lst('A') -> 'bls') r where (r ->> 'amending')::boolean$q$, 'KLZG0000002');
select pg_temp.t('docs', 'the rest goes without its copy', pg_temp.tdr('t4', 'A', '{l_a2y}'));
rollback to s; savepoint s;
select pg_temp.raw(format('update bookings set pod_agent_id = %L where id = %L', pg_temp.g('B'), pg_temp.g('a2'))) \g /dev/null
select pg_temp.v('aadm', 'a booking moved to another agent: its line, its BL and the paper with it are gone', $q$select concat_ws('|', j -> 0 ->> 'bls', j -> 0 ->> 'doc_id' is null, j::text ~ 'ZG-A2') from kl_agent_tdrs() j$q$, '1|t|f');
select pg_temp.v('aadm', 'the file too', format('select (select count(*) from kl_agent_doc_file(%L)) + (select count(*) from kl_agent_doc_file(%L))', pg_temp.doc('t1', null), pg_temp.doc('t1', 'l_a2x')), '0');
select pg_temp.v('badm', 'the new agent does not get the old one''s paper', $q$select (kl_agent_tdrs()::text ~ 'ZG-A2')::text$q$, 'false');
rollback to s; savepoint s;
insert into company_email_settings (tenant_id, from_address, from_name, portal_url, subject_prefix) values (pg_temp.g('K'), 'desk@example.test', 'Kinetic desk', 'https://portal.example.test', 'Kinetic');
select pg_temp.v('docs', 'an address but no mailbox: not sent, and it says so', format($q$select (%s) ->> 'mail'$q$, replace(pg_temp.tdr('t5', 'A', '{l_a1,l_a2x}'), 'select ', '')), 'not sent');
update kl_settings set value = 'true' where key = 'mailbox_connected' and tenant_id = pg_temp.g('K');
select pg_temp.v('docs', 'with a mailbox it is queued', format($q$select (%s) ->> 'mail'$q$, replace(pg_temp.tdr('t6', 'A', '{l_a1,l_a2x}', 'one@example.test; two@example.test'), 'select ', '')), 'queued');
select pg_temp.v('pg', 'one mail each, with the BLs and the total, no draft number and no inside word', $q$select concat_ws('|', count(*), bool_and(body like '%KLZG0000001, booking ZG-A1: 2X20GP%BL not issued yet, booking ZG-A2: 1X40HC%Total containers: 4%https://portal.example.test/agent/tdr%'), bool_or(body ~ '(KLZG0000003|MBLSECRET)'), min(status)) from notification_outbox where event_type = 'agent_tdr'$q$, '2|t|f|Queued');
rollback to s;
update kl_settings set value = 'false' where key = 'agent_portal' and tenant_id = pg_temp.g('K');
select pg_temp.t('docs', 'with the switch off: ' || f, f, 'not switched on') from unnest(array['select kl_tdr_list(null)', pg_temp.tdr('t7', 'A', '{l_a1,l_a2x}')]) f;
select pg_temp.t('admin', 'with the switch off: the SOA list', 'select kl_agent_soas_staff(null)', 'not switched on');
update kl_settings set value = 'true' where key = 'agent_portal' and tenant_id = pg_temp.g('K');

\echo == notices of a booking follow the same rules
savepoint s;
select pg_temp.pg() \g /dev/null
update bookings set eta = eta + interval '3 days' where id in (pg_temp.g('a1'), pg_temp.g('b1'));
select pg_temp.v('pg', 'a new ETA: the agent of the booking', $q$select concat(pg_temp.bells('aadm', '%ETA%ZG-A1'), pg_temp.bells('badm', '%ETA%ZG-A1'), pg_temp.bells('badm', '%ETA%ZG-B1'))$q$, '101');
select pg_temp.raw(format('update bookings set pod_agent_id = %L where id = %L', pg_temp.g(a), pg_temp.g(b))) from (values ('X', 'late'), ('A', 'i1')) x(a, b) \g /dev/null
update bookings set eta = eta + interval '3 days' where id in (pg_temp.g('late'), pg_temp.g('i1'));
select pg_temp.v('pg', 'not one whose agreement is over, nor at a port where we are the agent', $q$select concat(pg_temp.bells('xadm', '%'), pg_temp.bells('aadm', '%ZG-I1'))$q$, '00');
select pg_temp.raw(format('insert into container_events (tenant_id, container_id, event, event_at, booking_id, source) values (%L, %L, %L, now(), %L, %L)', pg_temp.g('K'), pg_temp.g('c2'), 'gate_in_depot', pg_temp.g('a1'), 'staff')) \g /dev/null
select pg_temp.v('aadm', 'the booking is finished with a returned box', $q$select x ->> 'state' from jsonb_array_elements(kl_agent_booking('ZG-A1') -> 'containers') x where x ->> 'no' = (select 'TESU3000002')$q$, 'Empty returned');
rollback to s;

\echo == rule 5: the SOA
create function pg_temp.sp(p_id text, p_ext text default 'pdf', p_agent text default 'A') returns text language plpgsql as $$ begin if not exists (select 1 from t where k = p_id) then perform pg_temp.id(p_id); end if; return pg_temp.g('K') || '/agent-soa/' || pg_temp.g(p_agent) || '/' || pg_temp.g(p_id) || '.' || p_ext; end $$;
create function pg_temp.put(p text) returns text language sql as $$ select format('with x as (insert into storage.objects (bucket_id, name) values (%L, %L)) select 1', 'ff-doc-files', p) $$;
create function pg_temp.soa(p_id text, p_month date, p_ext text default 'pdf', p_agent text default 'A', p_note text default null) returns text language sql as $$ select format('select kl_agent_soa_send(%L, %L, %L, %L, %L)', pg_temp.g(p_id), p_month, pg_temp.sp(p_id, p_ext, p_agent), 'our soa.pdf', p_note) $$;
\set m 'date_trunc(\'month\', current_date)::date'
select pg_temp.t('aacc', 'an Accounts login puts a file in the folder of its office', pg_temp.put(pg_temp.sp('s1')));
select pg_temp.t(w, n, pg_temp.put(p), 'row-level security') from (values ('aops', 'an Operations login', pg_temp.sp('s2')), ('aview', 'a view-only login', pg_temp.sp('s2')), ('badm', 'the folder of another agent', pg_temp.sp('s2')), ('atemp', 'a temporary password', pg_temp.sp('s2')), ('xadm', 'no agreement', pg_temp.sp('s2', 'pdf', 'X')), ('cust', 'a customer', pg_temp.sp('s2')), ('docs', 'documents staff', pg_temp.sp('s2')),
  ('aadm', 'another kind of file', pg_temp.sp('s2', 'exe')), ('aadm', 'another folder', replace(pg_temp.sp('s2'), 'agent-soa', 'agent-tdr')), ('aadm', 'a deeper folder', replace(pg_temp.sp('s2'), '.pdf', '/x.pdf')), ('radm', 'an RKS Admin', pg_temp.sp('s2'))) x(w, n, p);
select pg_temp.v(w, 'reads no SOA file', $q$select count(*) from storage.objects where name like '%/agent-soa/%'$q$, '0') from unnest(array['aacc', 'badm', 'docs', 'plain', 'cust', 'radm']) w;
select pg_temp.v('admin', 'an Admin does', $q$select count(*) from storage.objects where name like '%/agent-soa/%'$q$, '1');
select pg_temp.t(w, 'the SOA list', 'select kl_agent_soas()', 'Admin and Accounts') from unnest(array['aops', 'agate', 'aview']) w;
select pg_temp.t('aops', 'an Operations login sends an SOA', pg_temp.soa('s1', :m), 'Admin and Accounts');
select pg_temp.t('aacc', 'the month after this one', pg_temp.soa('s1', (:m + interval '1 month')::date), 'has not begun');
select pg_temp.t('aacc', 'no month', pg_temp.soa('s1', null), 'Choose the month');
select pg_temp.t('aacc', 'a file that is not there', pg_temp.soa('s2', :m), 'did not finish');
select pg_temp.t('badm', 'the file of another agent', pg_temp.soa('s1', :m), 'did not finish');
select pg_temp.up(pg_temp.sp('s3'), '{"size": 11000000, "mimetype": "application/pdf"}'), pg_temp.up(pg_temp.sp('s4'), '{"size": 10, "mimetype": "text/html"}') \g /dev/null
select pg_temp.t('aacc', 'over 10 MB', pg_temp.soa('s3', :m), 'at most 10 MB');
select pg_temp.t('aacc', 'a web page called pdf', pg_temp.soa('s4', :m), 'Only a PDF');
select pg_temp.t('aacc', 'sends it, any day of the month', pg_temp.soa('s1', :m + 3, p_note => 'July and August'));
select pg_temp.t('aacc', 'the same file twice', pg_temp.soa('s1', :m), 'sent already');
select pg_temp.v('pg', 'the Admins hear of it, who alone can open it', $q$select concat(pg_temp.bells('admin', 'SOA from Demo Agent One'), pg_temp.bells('answer', 'SOA from%'), pg_temp.bells('plain', 'SOA%'))$q$, '100');
select pg_temp.v('aadm', 'it waits', $q$select concat_ws('|', jsonb_array_length(j), j -> 0 ->> 'month' = date_trunc('month', current_date)::date::text, j -> 0 ->> 'version', j -> 0 ->> 'status', j -> 0 ->> 'file_name', j -> 0 ->> 'sent_by', j -> 0 ->> 'our_doc_id') from kl_agent_soas() j$q$, '1|t|1|Waiting|our soa.pdf|Person aacc');
select pg_temp.v('badm', 'another agent sees nothing', 'select kl_agent_soas()::text', '[]');
select pg_temp.up(pg_temp.sp(x)) from unnest(array['s5', 's6', 's7', 's8']) x \g /dev/null
select pg_temp.t('aadm', 'a colleague sends a better file while it waits', pg_temp.soa('s5', :m));
select pg_temp.v('aacc', 'the new one stands, version 2', $q$select concat_ws('|', jsonb_array_length(j), j -> 0 ->> 'version') from kl_agent_soas() j$q$, '1|2');
create function pg_temp.dec(p_id text, p_yes boolean, p_path text default null, p_note text default null) returns text language sql as $$ select format('select kl_agent_soa_decide(%L, %L, %L, %L, %L)', pg_temp.g(p_id), p_yes, p_path, 'corrected.pdf', p_note) $$;
select pg_temp.t(w, 'decides', pg_temp.dec('s5', true), 'Only an Admin') from unnest(array['docs', 'answer', 'aadm']) w;
select pg_temp.t('radm', 'an RKS Admin decides', pg_temp.dec('s5', true), 'not switched on');
select pg_temp.t(w, 'the staff list', 'select kl_agent_soas_staff(null)', 'Only an Admin') from unnest(array['docs', 'aadm']) w;
select pg_temp.v('admin', 'the list of our Admin', $q$select string_agg(concat_ws('|', x ->> 'agent', x ->> 'status', x ->> 'version', x ->> 'path' is not null), ' ') from jsonb_array_elements(kl_agent_soas_staff('Waiting')) x where x ->> 'agent' like 'Demo%'$q$, 'Demo Agent One|Waiting|2|t');
select pg_temp.t('admin', 'the file that was replaced', pg_temp.dec('s1', true), 'newer file');
select pg_temp.t('admin', 'corrected without our file', pg_temp.dec('s5', false), 'Add our corrected');
select pg_temp.t('admin', 'corrected with the agent''s own file', pg_temp.dec('s5', false, pg_temp.sp('s5')), 'did not finish');
select pg_temp.t('admin', 'corrected with a file in another folder', pg_temp.dec('s5', false, pg_temp.g('K') || '/agent-soa/' || pg_temp.g('B') || '/x.pdf'), 'did not finish');
select pg_temp.t('admin', 'puts our file there', pg_temp.put(replace(pg_temp.sp('s5'), '.pdf', '-ours-1.pdf')));
select pg_temp.t('admin', 'sends ours', pg_temp.dec('s5', false, replace(pg_temp.sp('s5'), '.pdf', '-ours-1.pdf'), 'Two lines were double'));
select pg_temp.v('aacc', 'the agent sees the corrected SOA', $q$select concat_ws('|', j ->> 'status', j ->> 'our_file_name', j ->> 'our_note', j ->> 'our_doc_id' is not null, j ->> 'decided_at' is not null) from (select kl_agent_soas() -> 0 j) x$q$, 'Changed|corrected.pdf|Two lines were double|t|t');
create function pg_temp.ours() returns uuid language sql security definer set search_path = public, pg_temp as $$ select our_doc_id from kl_agent_soa_files where id = pg_temp.g('s5') $$;
select pg_temp.v(w, n, format('select coalesce((select f.file_name from kl_agent_doc_file(%L) f), %L)', d, 'none'), x) from (values ('aacc', 'opens ours', pg_temp.ours(), 'corrected.pdf'), ('aacc', 'and theirs', pg_temp.g('s5'), 'our soa.pdf'), ('aops', 'not an Operations login', pg_temp.ours(), 'none'), ('badm', 'not another agent', pg_temp.ours(), 'none'), ('aacc', 'not the file that was replaced', pg_temp.g('s1'), 'none')) x(w, n, d, x);
select pg_temp.v('pg', 'Admin and Accounts logins are told', $q$select concat(pg_temp.bells('aadm', 'Corrected SOA%'), pg_temp.bells('aacc', 'Corrected SOA%'), pg_temp.bells('aops', 'Corrected%'), pg_temp.bells('badm', 'Corrected%'))$q$, '1100');
select pg_temp.t('aacc', 'another file after our answer', pg_temp.soa('s6', :m), 'is final. Write us a message if you do not agree.');
select pg_temp.t('admin', 'a second answer', pg_temp.dec('s5', true), 'decided already');
select pg_temp.t('aacc', 'the month before', pg_temp.soa('s6', (:m - interval '1 month')::date));
select pg_temp.t('admin', 'approves that', pg_temp.dec('s6', true));
select pg_temp.v('aacc', 'approved', $q$select string_agg(x ->> 'status', ' ' order by x ->> 'month' desc) from jsonb_array_elements(kl_agent_soas()) x$q$, 'Changed Approved');
savepoint e;
select pg_temp.pg() \g /dev/null
update kl_agency_agreements set valid_to = current_date - 60 where agent_id = pg_temp.g('A');
select pg_temp.v('aacc', '60 days after the agreement ended: still reads', 'select jsonb_array_length(kl_agent_soas())', '2');
select pg_temp.v('aacc', 'opens the file', format('select count(*) from kl_agent_doc_file(%L)', pg_temp.g('s6')), '1');
select pg_temp.t('aacc', 'puts a file', pg_temp.put(pg_temp.sp('s9')));
select pg_temp.t('aacc', 'and sends', pg_temp.soa('s9', (:m - interval '2 months')::date));
select pg_temp.t('aadm', 'but sees no booking', 'select kl_agent_bookings()', 'You can send your SOA and write to us until');
select pg_temp.t('aadm', 'and no TDR', 'select kl_agent_tdrs()', 'not active');
select pg_temp.pg() \g /dev/null
update kl_agency_agreements set valid_to = current_date - 61 where agent_id = pg_temp.g('A');
select pg_temp.t('aacc', 'day 61', 'select kl_agent_soas()', 'Write to us by mail');
select pg_temp.v('aacc', 'day 61: no file', format('select count(*) from kl_agent_doc_file(%L)', pg_temp.g('s6')), '0');
rollback to e;
select pg_temp.t('aacc', 'another file after the approval', pg_temp.soa('s7', (:m - interval '1 month')::date), 'is final');
select pg_temp.t('aadm', 'the old statement page: ' || f, 'select ' || f, 'on the SOA page') from unnest(array['kl_agent_statements()', 'kl_agent_statement_lines(null)', 'kl_agent_answer_line(null, true, null)', 'kl_agent_dispute_note(null, null)', 'kl_agent_confirm_statement(null)']) f;
select pg_temp.t('aadm', 'a statement answer by the side door', $q$select kl_portal_request('soa_confirm', null, '{}')$q$, 'not open');

\echo == requests of the office
create function pg_temp.ask(p_pol text, p_pod text, p_more jsonb default '{}') returns text language sql as $$ select format('select kl_portal_request_booking(%L)', jsonb_build_object('direction', 'Export', 'customerName', 'Shipper abroad', 'bookingPartyName', 'Somebody else', 'pol', p_pol, 'pod', p_pod, 'containerQty', '2', 'containerType', '20GP', 'commodity', 'Tiles') || p_more) $$;
create function pg_temp.req(p_pod text) returns uuid language sql security definer set search_path = public, pg_temp as $$ select r.id from booking_requests r where r.tenant_id = pg_temp.g('K') and r.payload ->> 'customerName' = 'Shipper abroad' and r.payload ->> 'pol' || '-' || (r.payload ->> 'pod') = p_pod order by r.created_at desc limit 1 $$;
select pg_temp.t('aadm', 'ports that are not theirs', pg_temp.ask('Mundra', 'Sohar'), 'One of the two ports must be yours: Jebel Ali');
select pg_temp.t('aadm', 'the same port twice', pg_temp.ask('Jebel Ali', 'JEBEL ALI'), 'are the same');
select pg_temp.t('aview', 'a view-only login', pg_temp.ask('Mundra', 'Jebel Ali'), 'Your login cannot');
select pg_temp.t('atemp', 'a temporary password', pg_temp.ask('Mundra', 'Jebel Ali'), 'password');
select pg_temp.t('aops', 'an export to their port', pg_temp.ask('Mundra', 'Jebel Ali'));
select pg_temp.t('oadm', 'an import from their port', pg_temp.ask('Shanghai', 'Nhava Sheva'));
select pg_temp.t('oadm', 'a cross trade', pg_temp.ask('Shanghai', 'Jebel Ali', '{"hazardous": true}'));
select pg_temp.v('pg', 'the way of the cargo follows from the ports', $q$select string_agg(payload ->> 'direction', ' ' order by payload ->> 'pol', payload ->> 'pod') from booking_requests where payload ->> 'customerName' = 'Shipper abroad'$q$, 'Export Export Import');
select pg_temp.v('pg', 'the others who answer agents hear of it', $q$select concat(pg_temp.bells('answer', 'From the agent Demo Agent One'), pg_temp.bells('plain', 'From the agent%'))$q$, '10');
select pg_temp.v('aadm', 'the whole office sees it', $q$select concat_ws('|', x ->> 'kind', x ->> 'summary', x ->> 'status', x ->> 'sent_by', x ->> 'ref') from jsonb_array_elements(kl_agent_requests()) x$q$, 'booking|2 x 20GP, Mundra to Jebel Ali, Tiles, Shipper abroad|Waiting|Person aops');
select pg_temp.v('badm', 'another office does not', 'select kl_agent_requests()::text', '[]');
create function pg_temp.appr(p uuid) returns uuid language sql security definer as $$ select id from public.approvals where entity_id = p::text order by requested_at desc limit 1 $$;
select pg_temp.t('admin', 'accepting it without a customer', format('select kl_decide_portal_request(%L, true)', pg_temp.appr(pg_temp.req('Mundra-Jebel Ali'))), 'Choose the customer');
create function pg_temp.party(p_req text, p_party text) returns text language sql as $$ select format('select kl_agent_request_set_party(%L, %L)', pg_temp.req(p_req), pg_temp.g(p_party)) $$;
select pg_temp.t(w, 'choosing the customer', pg_temp.party('Mundra-Jebel Ali', 'P'), 'do not have access') from unnest(array['plain', 'aadm', 'cust']) w;
select pg_temp.t('answer', 'a customer who is not active', pg_temp.party('Mundra-Jebel Ali', 'P2'), 'active customer');
select pg_temp.t('answer', 'chooses the customer', pg_temp.party('Mundra-Jebel Ali', 'P'));
select pg_temp.t('admin', 'accepts it', format('select kl_decide_portal_request(%L, true)', pg_temp.appr(pg_temp.req('Mundra-Jebel Ali'))));
select pg_temp.t('admin', 'the customer after that', pg_temp.party('Mundra-Jebel Ali', 'P'), 'decided already');
create function pg_temp.made(p text) returns text language sql security definer set search_path = public, pg_temp as $$ select concat_ws('|', b.direction, b.booking_party_name, coalesce((select a.name from agents a where a.id::text = b.origin_agent_id), '-'), coalesce((select a.name from agents a where a.id = b.pod_agent_id), '-'), b.cross_trade, b.container_qty, b.hazmat_status) from bookings b join booking_requests r on r.booking_id = b.id where r.id = pg_temp.req(p) $$;
select pg_temp.v('pg', 'the booking has the customer, and this agent at the POD', $q$select pg_temp.made('Mundra-Jebel Ali')$q$, 'Export|Alpha Test Co|-|Demo Agent One|f|2|Non-Haz');
select pg_temp.v('aview', 'the office sees the booking', $q$select concat_ws('|', x ->> 'status', kl_agent_booking(x ->> 'ref') ->> 'end') from jsonb_array_elements(kl_agent_requests()) x$q$, 'Accepted|POD');
select pg_temp.v('pg', 'and is told on its own page', $q$select link from notifications where user_id = pg_temp.g('aops') and title = 'Your booking request'$q$, '/agent/requests');
select pg_temp.t('admin', 'sets and accepts: ' || r, 'select 1 from (' || pg_temp.party(r, 'P') || ' offset 0) a') from unnest(array['Shanghai-Nhava Sheva', 'Shanghai-Jebel Ali']) r;
select pg_temp.t('admin', 'accepts ' || r, format('select kl_decide_portal_request(%L, true)', pg_temp.appr(pg_temp.req(r)))) from unnest(array['Shanghai-Nhava Sheva', 'Shanghai-Jebel Ali']) r;
select pg_temp.v('pg', r, format('select pg_temp.made(%L)', r), x) from (values ('Shanghai-Nhava Sheva', 'Import|Alpha Test Co|Demo Agent Three|-|f|2|Non-Haz'), ('Shanghai-Jebel Ali', 'Export|Alpha Test Co|Demo Agent Three|-|t|2|Haz')) x(r, x);
select pg_temp.v('badm', 'B has no part in A''s cross trade', $q$select jsonb_array_length(kl_agent_bookings())$q$, '1');
select pg_temp.t('badm', 'asks for a booking', pg_temp.ask('Nhava Sheva', 'Jebel Ali'));
select pg_temp.t('admin', 'not accepted, with a reason', format('select kl_decide_portal_request(%L, false, %L)', pg_temp.appr(pg_temp.req('Nhava Sheva-Jebel Ali')), 'No space this month'));
select pg_temp.v('badm', 'reads the reason', $q$select concat_ws('|', x ->> 'status', x ->> 'reason') from jsonb_array_elements(kl_agent_requests()) x$q$, 'Not accepted|No space this month');
select pg_temp.t('badm', 'writes a request in the name of another agent', format($q$insert into booking_requests (tenant_id, requested_by_user, party_id, agent_id, status, payload) values (%L, %L, %L, %L, 'Submitted', '{"customerName": "forged"}') returning 1$q$, pg_temp.g('K'), pg_temp.g('badm'), pg_temp.g('P'), pg_temp.g('A')));
select pg_temp.v('pg', 'it carries their own name and no customer', $q$select concat_ws('|', agent_id = pg_temp.g('B'), party_id is null) from booking_requests where payload ->> 'customerName' = 'forged'$q$, 't|t');
create function pg_temp.bl(p_booking text, p_note text) returns text language sql as $$ select format('select kl_portal_request(%L, %L, %L)', 'hbl_change', pg_temp.g(p_booking), jsonb_build_object('note', p_note)) $$;
select pg_temp.t(w, n, pg_temp.bl(b, c), x) from (values ('aops', 'a BL change on another agent''s booking', 'b1', 'change the consignee', 'not found'), ('aops', 'a BL change without words', 'a1', ' ok ', 'Type what should change'), ('aops', 'no booking', 'nothing', 'change the consignee', 'Choose the booking'), ('aops', 'a cancelled booking', 'canc', 'change the consignee', 'closed'), ('aview', 'a view-only login', 'a1', 'change the consignee', 'Your login cannot')) x(w, n, b, c, x);
select pg_temp.t('aops', 'asks for a BL change', pg_temp.bl('a1', 'Change the notify party to the consignee'));
select pg_temp.v('aadm', 'the office sees it', $q$select concat_ws('|', x ->> 'kind', x ->> 'ref', x ->> 'summary', x ->> 'status') from jsonb_array_elements(kl_agent_requests()) x where x ->> 'kind' = 'bl_change'$q$, 'bl_change|ZG-A1|Change the notify party to the consignee|Waiting');
create function pg_temp.blap() returns uuid language sql security definer as $$ select id from public.approvals where entity_type = 'portal_hbl_change' and booking_id = pg_temp.g('a1') $$;
select pg_temp.t('answer', 'accepts it', format('select kl_decide_portal_request(%L, true)', pg_temp.blap()));
select pg_temp.v('pg', 'the office is told once', $q$select concat_ws('|', count(*), min(title), min(link)) from notifications where user_id = pg_temp.g('aadm') and title like 'BL change%'$q$, '1|BL change on ZG-A1 approved|/agent/requests');

\echo == an Admin looks as the agent
create function pg_temp.look(p text) returns text language plpgsql as $$ declare r text; begin perform pg_temp.me('admin');
  perform set_config('request.headers', json_build_object('x-sd-view-as', (select id from portal_accounts where user_id = pg_temp.g('aacc')))::text, true); begin execute p into r; exception when others then r := 'ERROR ' || sqlerrm; end; return r; end $$;
grant select on portal_accounts to authenticated;
savepoint s; select case when pg_temp.look($q$select concat_ws('|', jsonb_array_length(kl_agent_soas()), jsonb_array_length(kl_agent_tdrs()), kl_agent_booking('ZG-B1') is null)$q$) = '2|1|t' then 'PASS' else 'FAIL' end || ' admin: View as shows what that login sees'; rollback to s;
select pg_temp.pg() \g /dev/null

select 'kl-agent-b-db ok';
rollback;
