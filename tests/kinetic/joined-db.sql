-- What the Kinetic packages of round 1 ask of each other once joined (3603, 3525 with 3562), as the real people on a LOCAL copy. Made-up bookings; rolled back.
--   psql -h /var/run/postgresql -d <copy> -f tests/kinetic/joined-db.sql
\ir release-rule-db/head.sql
begin;
select pg_temp.pg();
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
insert into agents (id, tenant_id, name, status) values ('00000000-0000-4000-8000-0000000000a1', :K, 'Test Sohar Agency', 'Active'), ('00000000-0000-4000-8000-0000000000a2', :K, 'Test India Agency', 'Active'), ('00000000-0000-4000-8000-0000000000a3', :K, 'Test Dubai Agency', 'Active');
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty, origin_agent_id, pod_agent_id, gross_weight_kg) values
  ('00000000-0000-4000-8000-0000000000b1', :K, 'TJ-IMP', 'nvocc', 'Import', 'SOHAR', 'NHAVA SHEVA', '2026-12-05', 'Prepaid', '20GP', 1, '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', 9000),
  ('00000000-0000-4000-8000-0000000000b2', :K, 'TJ-EXP', 'nvocc', 'Export', 'MUNDRA', 'JEBEL ALI', '2026-12-05', 'Collect', '20GP', 1, null, '00000000-0000-4000-8000-0000000000a3', 9000),
  ('00000000-0000-4000-8000-0000000000b3', :K, 'TJ-COAST', 'nvocc', 'Export', 'MUNDRA', 'NHAVA SHEVA', '2026-12-05', 'Collect', '20GP', 1, null, '00000000-0000-4000-8000-0000000000a2', 9000),
  ('00000000-0000-4000-8000-0000000000b4', :K, 'TJ-COASTI', 'nvocc', 'Import', 'Jawaharlal Nehru (Nhava Sheva)', 'MUNDRA PORT SEZ', '2026-12-05', 'Prepaid', '20GP', 1, null, null, 9000);
insert into pg_temp.t values ('imp', '00000000-0000-4000-8000-0000000000b1'), ('exp', '00000000-0000-4000-8000-0000000000b2'), ('coast', '00000000-0000-4000-8000-0000000000b3'), ('coasti', '00000000-0000-4000-8000-0000000000b4');
insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) select :K, id, 'House', 'Draft', 'Draft', 'KLTJTJ0000' || row_number() over (order by k) from pg_temp.t;
insert into pg_temp.t select 'bl_' || t.k, l.id from bls l join pg_temp.t t on t.id = l.booking_id;
create or replace function pg_temp.is(what text, got text, want text) returns text language sql as $$ select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || what || ' [' || coalesce(got, 'nothing') || case when got is distinct from want then ', wanted ' || coalesce(want, 'nothing') else '' end || ']' $$;
create or replace function pg_temp.asks(b text) returns text language sql as $$ select string_agg(r ->> 'key', ' ' order by r ->> 'key') from jsonb_array_elements(kl_release_state(pg_temp.g(b)) -> 'rows') r where r ->> 'key' in ('agent', 'freight') $$;

\echo == who collects: never an agent at a port of ours
select pg_temp.me('chi');
select pg_temp.is('import from Sohar, Prepaid', pg_temp.asks('imp'), 'agent'); select pg_temp.is('export to Jebel Ali, Collect', pg_temp.asks('exp'), 'agent');
select pg_temp.is('export to Nhava Sheva, Collect: we collect', pg_temp.asks('coast'), 'freight'); select pg_temp.is('import from Nhava Sheva, Prepaid: we collected', pg_temp.asks('coasti'), 'freight');
select pg_temp.is(k || ' card says who collects', kl_release_state(pg_temp.g(k)) ->> 'agent_collects', w) from (values ('imp', 'true'), ('exp', 'true'), ('coast', 'false'), ('coasti', 'false')) v(k, w);
select pg_temp.t(w, 'no confirmation is taken for ' || k, format('select kl_agent_collected(%L, null, current_date)', pg_temp.g(k)), 'does not collect') from unnest(array['coast', 'coasti']) k, unnest(array['chi', 'sid']) w;
select pg_temp.t('chi', 'the agent abroad confirms', format('select kl_agent_collected(%L, null, current_date)', pg_temp.g('exp')), '');

\echo == closing asks for the outside agent only
select pg_temp.pg();
select pg_temp.is('import: the agent abroad is the one', (select (blockers::text like '%agent''s account%')::text from _kl_close_state(pg_temp.g('imp'))), 'true');
select pg_temp.is('two ports of ours: nobody is missed', (select (blockers::text || waits::text like '%agent%')::text from _kl_close_state(pg_temp.g('coast'))), 'false');
update bookings set origin_agent_id = null where id = pg_temp.g('imp');
select pg_temp.is('import with only a wrong agent at our port: the one abroad is missed', (select (waits::text like '%no agent%')::text from _kl_close_state(pg_temp.g('imp'))), 'true');

\echo == surrendered BLs
insert into release_overrides (tenant_id, booking_id, reason, approved_by) select :K, id, 'made up for the test', 'test' from pg_temp.t where k not like 'bl_%';
set local session_replication_role = replica; update bls set bl_type = 'Surrender', status = 'Issued', issued_at = now() where id in (select id from pg_temp.t where k like 'bl_%'); set local session_replication_role = origin;
select pg_temp.me('chi');
select pg_temp.is(ref, (select pod_agent || ': ' || state from kl_surrender_board() where booking_ref = ref), w) from (values ('TJ-IMP', 'Kinetic delivers: DO pending'), ('TJ-EXP', 'Test Dubai Agency: Send to agent'), ('TJ-COAST', 'Kinetic delivers: Done'), ('TJ-COASTI', 'Kinetic delivers: DO pending')) v(ref, w);

\echo == the BL screen reads the pass of the House BL only
select pg_temp.pg(); delete from release_overrides where booking_id = pg_temp.g('imp');
insert into release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (:K, pg_temp.g('imp'), 'only the DO of the test', 'test', 'DO', '{local,agent}');
select pg_temp.me('chi'); select pg_temp.is('a pass for the DO alone', kl_bl_checks(pg_temp.g('imp')) -> 'paid' ->> 'passed', null);
select pg_temp.pg(); update release_overrides set what = 'BL' where booking_id = pg_temp.g('imp'); select pg_temp.me('chi'); select pg_temp.is('a pass for the House BL', kl_bl_checks(pg_temp.g('imp')) -> 'paid' -> 'passed' ->> 'reason', 'only the DO of the test');
select pg_temp.t('sid', 'passes the House BL alone', format('select kl_release_pass(%L, %L, ''BL'')', pg_temp.g('imp'), 'agreed with the customer'), 'nothing here');
select pg_temp.pg(); set local session_replication_role = replica; update bookings set container_details = '[{"containerNo":"TESU1234567","containerType":"20GP","grossWeight":"8000"}]' where id = pg_temp.g('imp'); set local session_replication_role = origin;
select pg_temp.me('chi'); select pg_temp.is('weights that do not add up are said', kl_bl_checks(pg_temp.g('imp')) ->> 'weight', 'The containers add up to 8000 kg, but the booking says 9000 kg gross.');

\echo == the approval covers what prints
select pg_temp.pg();
select _kl_bl_stamp(pg_temp.g('imp'), 'Original', '{}') was \gset
update bookings set free_days = '{"20 dry":{"label":"20'' dry","o_":1,"t":{"d":9,"s":"typed"}},"40 reefer":{"label":"40'' reefer","o_":2,"t":{"d":5,"s":"typed"}}}' where id = pg_temp.g('imp');
select _kl_bl_stamp(pg_temp.g('imp'), 'Original', '{}') now_ \gset
select pg_temp.is('free days of one container type changed: approve again', (:'was' <> :'now_')::text, 'true');
update kl_own_ports set to_date = '2026-11-30' where tenant_id = :K and code = 'INNSA';
select pg_temp.is('the delivery agent changed: approve again', (:'now_' <> _kl_bl_stamp(pg_temp.g('imp'), 'Original', '{}'))::text, 'true');

\echo == a House BL number once
select pg_temp.pg(); insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) values (:K, pg_temp.g('exp'), 'House', 'Draft', 'Draft', 'KLTJTJ990001'); -- given, then the BL goes
delete from bls where bl_number = 'KLTJTJ990001';
select pg_temp.t('chi', 'a number that a BL carried and that is gone', format($q$insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) values (auth_tenant_id(), %L, 'House', 'Draft', 'Draft', 'KLTJTJ990001')$q$, pg_temp.g('imp')), 'never used twice');
select pg_temp.t('sid', 'typed on another booking, an Admin too', format($q$update bookings set hbl_no = 'KLTJTJ990001' where id = %L returning 'ok'$q$, pg_temp.g('coast')), 'never used twice');
select pg_temp.t('chi', 'its own number', format($q$update bookings set hbl_no = 'KLTJTJ990002' where id = %L returning 'ok'$q$, pg_temp.g('exp')), '');
select pg_temp.t('chi', 'a Master BL may carry it', format($q$insert into bls (tenant_id, booking_id, role, bl_type, status, bl_number) values (auth_tenant_id(), %L, 'Master', 'Draft', 'Draft', 'KLTJTJ990002') returning 'ok'$q$, pg_temp.g('coast')), '');
select pg_temp.t('pg', 'but not become a House BL with it', format($q$update bls set role = 'House' where booking_id = %L and role = 'Master' returning 'ok'$q$, pg_temp.g('coast')), 'never used twice');
\echo == terminal handling: one line per container type, added up (3605)
select pg_temp.pg();
set local session_replication_role = replica;
update bookings set container_qty = 3 where id = pg_temp.g('exp');
insert into invoices (id, tenant_id, booking_id, series, fy_code, type, status, party_name, currency, invoice_date) values ('00000000-0000-4000-8000-0000000000f1', :K, pg_temp.g('exp'), 'KLPF', '2627', 'AR', 'Draft', 'TEST', 'INR', '2026-12-05');
insert into invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, uom, rate, gst_rate) values (:K, '00000000-0000-4000-8000-0000000000f1', 1, 'Terminal handling (THC)', 2, '20GP', 1, 18), (:K, '00000000-0000-4000-8000-0000000000f1', 2, 'Terminal handling (THC)', 1, '40RF', 1, 18);
set local session_replication_role = origin;
create or replace function pg_temp.boxsay() returns text language sql as $$ select string_agg(distinct x ->> 'text', ' / ') from jsonb_path_query(invoice_check('00000000-0000-4000-8000-0000000000f1'), 'strict $.**?(@.topic == "Containers")') x $$;
select pg_temp.me('sud'); select pg_temp.is('2 and 1 on a booking of 3', pg_temp.boxsay(), null);
select pg_temp.pg(); update invoice_lines set qty = 3 where invoice_id = '00000000-0000-4000-8000-0000000000f1' and line_no = 1;
select pg_temp.me('sud'); select pg_temp.is('3 and 1 on a booking of 3', pg_temp.boxsay(), 'Terminal handling (THC) is for 4; the booking has 3 containers.');

rollback;
