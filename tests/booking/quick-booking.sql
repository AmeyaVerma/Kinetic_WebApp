-- SQL 4085 (kr/160): quick booking. Five fields make the booking, Admins only; staff are told without the rate; the sell goes into the rates with the containers. Rolled back.
begin;
\ir ../payments/people.sql
create temp table port_ (k text, co text, id uuid); create temp table made_ (k text primary key, id uuid, ref text, again boolean); create temp table cust_ (co text, id uuid);
set local session_replication_role = replica;
insert into port_ select x.k, c.co, gen_random_uuid() from (values ('in'), ('in2'), ('out'), ('out2'), ('none')) x(k), (values ('rks'), ('kinetic')) c(co);
insert into public.sea_ports (id, tenant_id, name, code, country) select p.id, pg_temp.co(p.co), 'TEST ' || upper(p.k), 'T' || upper(p.k), case when p.k like 'in%' then 'India' when p.k like 'out%' then 'Oman' end from port_ p;
insert into cust_ select c.co, gen_random_uuid() from (values ('rks'), ('kinetic')) c(co);
insert into public.parties (id, tenant_id, code, display_name, legal_name, status) select c.id, pg_temp.co(c.co), 'TQC1', 'TEST Quick customer', 'TEST Quick customer', 'Active' from cust_ c;
insert into public.lines (tenant_id, name) values (pg_temp.co('rks'), 'TEST QUICK LINE');
update public.company_settings set kyc_block_on = true where tenant_id in (pg_temp.co('rks'), pg_temp.co('kinetic'));
set local session_replication_role = origin;
grant all on port_, made_, cust_ to authenticated;
create function pg_temp.q(co text, pol text, pod text, fpod text, ocean text, inc text, nv boolean default false, key uuid default gen_random_uuid()) returns jsonb language sql as $$
  select jsonb_build_object('party', (select id from cust_ c where c.co = q.co), 'pol', (select id from port_ x where x.k = q.pol and x.co = q.co), 'pod', (select id from port_ x where x.k = q.pod and x.co = q.co), 'fpod', (select id from port_ x where x.k = q.fpod and x.co = q.co), 'ocean', q.ocean, 'incentive', q.inc, 'nv', q.nv, 'key', q.key) $$;
create function pg_temp.mk(k text, p jsonb) returns void language sql as $$ insert into made_ select k, b.id, b.ref, b.again from public.quick_booking(p) b $$;
create function pg_temp.bad(p jsonb, t text) returns void language plpgsql as $$ begin perform pg_temp.no(format('select * from public.quick_booking(%L)', p), t); end $$;

select pg_temp.be('sud', 'rks');
select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '1200', '100'), 'for Admins');
select pg_temp.no('select * from public.quick_bookings', 'permission denied');

select pg_temp.be('capt', 'rks');
select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '1200', '100') - 'party', 'booking party'); select pg_temp.bad(pg_temp.q('rks', null, 'in', null, '1200', '100'), 'Choose the POL'); select pg_temp.bad(pg_temp.q('rks', 'out', null, null, '1200', ''), 'Choose the POD');
select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '', ''), 'ocean freight per TEU'); select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '100', '-1'), 'less than zero');
select pg_temp.bad(pg_temp.q('rks', 'in', 'in2', null, '100', ''), 'Both ports are in India'); select pg_temp.bad(pg_temp.q('rks', 'out', 'out2', null, '100', ''), 'must be in India');
select pg_temp.bad(pg_temp.q('rks', 'out', 'out', null, '100', ''), 'cannot be the same'); select pg_temp.bad(pg_temp.q('rks', 'none', 'in', null, '100', ''), 'country of TEST NONE'); select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '100', '', true), 'Not available');
select pg_temp.bad(jsonb_set(pg_temp.q('rks', 'out', 'in', null, '100', ''), '{party}', to_jsonb((select id from cust_ where co = 'kinetic'))), 'booking party');
select pg_temp.bad(pg_temp.q('rks', 'out', 'in', null, '1200', '100'), 'blocked: KYC');
select pg_temp.back();
set local session_replication_role = replica; update public.company_settings set kyc_block_on = false where tenant_id in (pg_temp.co('rks'), pg_temp.co('kinetic')); set local session_replication_role = origin;
select pg_temp.be('capt', 'rks');
select pg_temp.mk('a', pg_temp.q('rks', 'out', 'in', 'in2', '1200', '100', false, '00000000-0000-4000-8000-0000000000a1'));
select pg_temp.mk('a2', pg_temp.q('rks', 'out', 'in', 'in2', '1200', '100', false, '00000000-0000-4000-8000-0000000000a1'));
select pg_temp.yes('sent twice = one booking', a.id = b.id and a.ref = b.ref and b.again and not a.again) from made_ a, made_ b where a.k = 'a' and b.k = 'a2';
select pg_temp.yes('the booking: import, ports, customer also the consignee', s.booking_type = 'Import' and s.origin = 'TEST OUT' and s.destination = 'TEST IN' and s.fpod = 'TEST IN2' and s.consignee = s.customer_name and s.ref ~ '^RKSF') from public.ff_shipments_read() s join made_ m on m.id = s.id where m.k = 'a';
select pg_temp.yes('what is missing', o.missing @> array['Shipping line', 'Containers', 'Commodity', 'MBL freight terms', 'HBL freight terms', 'Shipper'] and not o.missing @> array['Consignee']) from made_ m, public.quick_bookings_open(m.id) o where m.k = 'a';
select pg_temp.yes('the sell waits for the containers', q.ocean = 1200 and q.incentive = 100) from made_ m, public.quick_sell(m.id) q where m.k = 'a';

select pg_temp.be('chi', 'rks');
select pg_temp.yes('staff see what to fill in', count(*) = 1) from made_ m, public.quick_bookings_open(m.id) o where m.k = 'a';
select pg_temp.yes('staff never read the sell', count(*) = 0) from made_ m, public.quick_sell(m.id) q where m.k = 'a';
select pg_temp.yes('staff are told, without a rate', count(*) = 1 and bool_and(n.body !~ '1,?[23]00' and n.link = '/freight/' || m.id)) from public.notifications n, made_ m where m.k = 'a' and n.user_id = auth.uid() and n.title like '%' || m.ref || '%' group by m.id;
insert into public.ff_containers (ff_shipment_id, size_type) select m.id, '40HC' from made_ m where m.k = 'a'; insert into public.ff_containers (ff_shipment_id, size_type) select m.id, '40HC' from made_ m where m.k = 'a'; insert into public.ff_containers (ff_shipment_id, size_type) select m.id, '20GP' from made_ m where m.k = 'a';
select pg_temp.back();
select pg_temp.yes('a 40'' is two TEUs', r.sell_rate = 2600 and r.incentive_rate = 200 and r.buy_rate = 0 and r.saved_qty = 2) from public.ff_agent_rates r join made_ m on m.id = r.ff_shipment_id where m.k = 'a' and r.container_type = '40HC';
select pg_temp.yes('a 20'' is one', r.sell_rate = 1300 and r.incentive_rate = 100) from public.ff_agent_rates r join made_ m on m.id = r.ff_shipment_id where m.k = 'a' and r.container_type = '20GP';
select pg_temp.yes('the history names the Admin', count(*) = 2 and bool_and(u.changed_by = (select id from people_ where who = 'capt'))) from public.ff_agent_rates_audit u join made_ m on m.id = u.ff_shipment_id where m.k = 'a' and u.field = 'Added';
select pg_temp.be('capt', 'rks');
select pg_temp.yes('it waits no longer', count(*) = 0) from made_ m, public.quick_sell(m.id) q where m.k = 'a';
select public.save_agent_rates(m.id, '[{"container_type":"40HC","currency":"USD","sell_rate":2500,"buy_rate":2000,"rebate_rate":0,"incentive_rate":0},{"container_type":"20GP","currency":"USD","sell_rate":1300,"buy_rate":0,"rebate_rate":0,"incentive_rate":100}]', (select max(r.updated_at)::text from public.ff_agent_rates r where r.ff_shipment_id = m.id)) from made_ m where m.k = 'a';
select pg_temp.be('chi', 'rks');
insert into public.ff_containers (ff_shipment_id, size_type) select m.id, '40HC' from made_ m where m.k = 'a';
update public.ff_containers c set size_type = '20OT' from made_ m where m.k = 'a' and c.ff_shipment_id = m.id and c.size_type = '20GP';
select pg_temp.back();
select pg_temp.yes('a rate an Admin changed stays', r.sell_rate = 2500 and r.incentive_rate = 0 and r.buy_rate = 2000) from public.ff_agent_rates r join made_ m on m.id = r.ff_shipment_id where m.k = 'a' and r.container_type = '40HC';
select pg_temp.eq('a corrected type takes the rate along', string_agg(r.container_type || ' ' || r.sell_rate::int, ', ' order by r.container_type), '20OT 1300, 40HC 2500') from public.ff_agent_rates r join made_ m on m.id = r.ff_shipment_id where m.k = 'a';

select pg_temp.be('capt', 'rks'); select pg_temp.mk('l', pg_temp.q('rks', 'out', 'in', null, '900', '') || '{"line": "Test Quick Line"}'); select pg_temp.mk('l2', pg_temp.q('rks', 'out', 'in', null, '900', '') || '{"line": "TEST Unknown"}');
select pg_temp.yes('the line of a quote is filled, an unknown one is not', (select s.line_name = 'TEST QUICK LINE' and s.line_id is not null from public.ff_shipments_read() s join made_ m on m.id = s.id where m.k = 'l') and (select s.line_name is null from public.ff_shipments_read() s join made_ m on m.id = s.id where m.k = 'l2'));

select pg_temp.be('seema', 'kinetic');
select pg_temp.mk('kf', pg_temp.q('kinetic', 'in', 'out', null, '500', ''));
select pg_temp.yes('Kinetic freight: export', s.booking_type = 'Export' and s.ref ~ '^KLF') from public.ff_shipments_read() s join made_ m on m.id = s.id where m.k = 'kf';
select pg_temp.mk('nv', pg_temp.q('kinetic', 'out', 'in', 'in2', '800', '50', true)); select pg_temp.mk('x', pg_temp.q('kinetic', 'out', 'out2', null, '800', '50', true)); select pg_temp.mk('mix', pg_temp.q('kinetic', 'out', 'in', null, '800', '', true));
select pg_temp.back();
select pg_temp.yes('NVOCC: import', b.direction = 'Import' and not b.cross_trade and b.booking_ref ~ '^KLNVO' and b.final_place_of_discharge = 'TEST IN2') from public.bookings b join made_ m on m.id = b.id where m.k = 'nv';
select pg_temp.yes('both ports abroad = cross trade', b.cross_trade) from public.bookings b join made_ m on m.id = b.id where m.k = 'x';
select pg_temp.be('chi', 'kinetic');
select pg_temp.yes('Kinetic staff are told', count(*) >= 3) from public.notifications n join made_ m on n.title like '%' || m.ref || '%' where n.user_id = auth.uid();
update public.bookings b set container_type = '40HC', container_qty = 2, container_details = '[{"containerType":"40HC"},{"containerType":"40HC"}]' from made_ m where m.k = 'nv' and b.id = m.id;
update public.bookings b set container_type = '20GP', container_qty = 2, container_details = '[{"containerType":"20GP"},{"containerType":"40HC"}]' from made_ m where m.k = 'mix' and b.id = m.id;
select pg_temp.back();
select pg_temp.yes('NVOCC sell per container, incentive inside it', h.per_box = 1700 and h.amount = 3400 and p.incentive_rate = 100) from made_ m join public.booking_charges h on h.booking_id = m.id join public.booking_rate_parts p on p.booking_id = m.id where m.k = 'nv';
select pg_temp.yes('20'' and 40'' together are left to an Admin', count(h.id) = 0) from made_ m left join public.booking_charges h on h.booking_id = m.id where m.k = 'mix';
update public.bookings b set container_type = '20GP', container_qty = 1, container_details = '[{"containerType":"20GP"}]' from made_ m where m.k = 'nv' and b.id = m.id;
select pg_temp.yes('NVOCC: another size takes its own rate', h.per_box = 850 and h.amount = 850 and p.incentive_rate = 50) from made_ m join public.booking_charges h on h.booking_id = m.id join public.booking_rate_parts p on p.booking_id = m.id where m.k = 'nv';
rollback;
