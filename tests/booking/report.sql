-- SQL 4091 (kr/168): dates behind the Company report's Lines, Lanes, Map, Turnaround and Free days. Admins only. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('nv', b.id) from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) order by b.booking_ref limit 1 \gset
set local session_replication_role = replica;
delete from public.ff_lifecycle_ticks where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_rollovers where ff_shipment_id = pg_temp.id('ff'); delete from public.booking_timeline where ff_shipment_id = pg_temp.id('ff') or booking_id = pg_temp.id('nv'); delete from public.kl_rollovers where booking_id = pg_temp.id('nv');
update public.ff_containers set discharged_on = null where ff_shipment_id = pg_temp.id('ff');
update public.ff_shipments set pol_etd = '2026-11-01', pod_eta = '2026-12-01', dsr_actual_arrival = null, free_days = 14, closed_at = '2026-12-20 20:00+00' where id = pg_temp.id('ff');
insert into public.booking_timeline (tenant_id, ff_shipment_id, kind, on_day, days) values (pg_temp.co('rks'), pg_temp.id('ff'), 'delay', '2026-11-10', 3), (pg_temp.co('rks'), pg_temp.id('ff'), 'delay', '2026-11-15', 4);
insert into public.ff_rollovers (tenant_id, ff_shipment_id, at_where, new_vessel, new_eta, reason_group, reason) values (pg_temp.co('rks'), pg_temp.id('ff'), 'POL', 'TEST', '2026-12-01', 'Line/Agent', 'space');
set local session_replication_role = origin;
create function pg_temp.one(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.report_figures() -> 'rows') x where x ->> 'id' = p $$;

select pg_temp.be('sud', 'rks'); select pg_temp.no('select public.report_figures()', 'for Admins');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no('select public.report_figures()', 'for Admins');
select pg_temp.be('dha', 'rks'); select pg_temp.no('select public.report_figures()', 'for Admins');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select public.report_figures()', 'for Admins');
select pg_temp.be('capt', 'rks');
select pg_temp.eq('ETD, ETA, roll-overs, both delays together, free days', concat_ws(' ', x ->> 'etd', x ->> 'eta', x ->> 'rolls', x ->> 'late', x ->> 'free'), '2026-11-01 2026-12-01 1 7 14') from pg_temp.one(pg_temp.id('ff')::text) x;
select pg_temp.eq('no arrival entered: none is made up', x ->> 'ata', null::text) from pg_temp.one(pg_temp.id('ff')::text) x;
select pg_temp.eq('closed at 01:30 in India counts as that day', x ->> 'closed', '2026-12-21') from pg_temp.one(pg_temp.id('ff')::text) x;
select pg_temp.eq('no Kinetic booking at RKS', pg_temp.one(pg_temp.id('nv')::text), null::jsonb);
select pg_temp.back(); set local session_replication_role = replica; update public.ff_shipments set dsr_actual_arrival = '2026-12-04' where id = pg_temp.id('ff'); set local session_replication_role = origin;
select pg_temp.be('seema', 'rks');
select pg_temp.eq('the actual arrival that was entered', x ->> 'ata', '2026-12-04') from pg_temp.one(pg_temp.id('ff')::text) x;
select pg_temp.be('seema', 'kinetic');
select pg_temp.eq('Kinetic NVOCC import is there', (x ->> 'imp')::boolean, true) from pg_temp.one(pg_temp.id('nv')::text) x;
select pg_temp.eq('no RKS booking at Kinetic', pg_temp.one(pg_temp.id('ff')::text), null::jsonb);
select pg_temp.back();
rollback;
