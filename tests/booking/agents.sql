-- SQL 4088 (kr/163): the Agents page: confirmation days and the agent's rebate credit. Admins only. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('nv', b.id) from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and public._nv_box_count(b.id) > 1 order by b.booking_ref limit 1 \gset
select set_config('t.n', public._nv_box_count(pg_temp.id('nv'))::text, true);
set local session_replication_role = replica;
delete from public.ff_containers where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff'); delete from public.booking_rate_parts where booking_id = pg_temp.id('nv');
update public.ff_shipments set number_of_containers = '10', size_of_container = '20GP', container_type = null, dsr_booking_request_sent = '2026-12-01', dsr_booking_confirmed = '2026-12-04' where id = pg_temp.id('ff');
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, line_paid_rate, saved_qty) values (pg_temp.co('rks'), pg_temp.id('ff'), '20GP', 'USD', 1300, 1000, 25, 1025, 10);
insert into public.booking_rate_parts (tenant_id, booking_id, rebate_rate) values (pg_temp.co('kinetic'), pg_temp.id('nv'), 30);
set local session_replication_role = origin;
create function pg_temp.one(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.agent_figures() -> 'rows') x where x ->> 'id' = p $$;

select pg_temp.be('sud', 'rks'); select pg_temp.no('select public.agent_figures()', 'for Admins');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no('select public.agent_figures()', 'for Admins');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select public.agent_figures()', 'for Admins');
select pg_temp.be('capt', 'rks');
select pg_temp.eq('sent, confirmed and rebate of 10 containers', concat_ws(' ', x ->> 'sent', x ->> 'conf', (x ->> 'rebate')::numeric::int), '2026-12-01 2026-12-04 250') from pg_temp.one(pg_temp.id('ff')::text) x;
select pg_temp.eq('no Kinetic booking at RKS', pg_temp.one(pg_temp.id('nv')::text), null::jsonb);
select pg_temp.back(); set local session_replication_role = replica; update public.ff_agent_rates set rebate_direction = 'to' where ff_shipment_id = pg_temp.id('ff'); set local session_replication_role = origin;
select pg_temp.be('seema', 'rks');
select pg_temp.eq('a rebate we give is no credit', (pg_temp.one(pg_temp.id('ff')::text) ->> 'rebate')::numeric::int, 0);
select pg_temp.be('seema', 'kinetic');
select pg_temp.eq('Kinetic NVOCC: rebate of every container', (pg_temp.one(pg_temp.id('nv')::text) ->> 'rebate')::numeric, 30 * current_setting('t.n')::numeric);
select pg_temp.back();
rollback;
