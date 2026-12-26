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

rollback;
