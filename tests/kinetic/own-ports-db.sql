-- Ports where Kinetic itself is the agent (3545): the list, agreements, SOA, commission, the month's money, worked out by hand. Rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/own-ports-db.sql
\set ON_ERROR_STOP 1
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
set client_min_messages = notice;
begin;
-- the month's figures checked here are the ones of before 3641, which stay while the switch nv_profit is off; the new ones are in nv-profit-db.sql
update public.kl_settings set value = 'false' where key = 'nv_profit';
create or replace function pg_temp.become(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true);
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); end $$;
create or replace function pg_temp.no(q text, part text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm ilike '%' || part || '%' then raise notice 'ok  refused: %', sqlerrm; return; end if; raise exception 'wrong refusal for [%]: %', q, sqlerrm; end;
  raise exception 'NOT REFUSED: %', q; end $$;
create or replace function pg_temp.eq(what text, got anyelement, want anyelement) returns void language plpgsql as $$ begin
  if got is distinct from want then raise exception '%: got %, wanted %', what, got, want; end if; raise notice 'ok  %: %', what, got; end $$;

-- 1. how the port is written
select pg_temp.eq('ours, in every spelling', (select string_agg(p, ' | ') from unnest(array['NHAVA SHEVA', 'Nhava-Sheva', 'NHAVA SHEVA (INNSA)', 'Nhava Sheva, India', 'Jawaharlal Nehru (Nhava Sheva)', 'JNPT', 'INNSA1', ' mundra ', 'MUNDRA PORT SEZ', 'Port of Mundra', 'INMUN', 'JEBEL ALI', 'Mundrapur', 'Kristiansand', 'ICD TUMB', '', null]) p
  where not public._kl_we_are_agent_on(:K, p, current_date)), 'JEBEL ALI | Mundrapur | Kristiansand | ICD TUMB | ');
select pg_temp.eq('no such list at RKS', public._kl_we_are_agent_on('1aca8f16-a17c-4a99-96a9-a67302d0a430', 'NHAVA SHEVA', current_date), false);

-- 2. made-up agents, and three bookings that sail in March 2031 (nothing else does): an import, an export and a cross trade
insert into public.agents (id, tenant_id, name, code, country, status, ports_covered) values
  ('00000000-0000-4000-8000-0000000000a1', :K, 'Test Sohar Agency', 'TSA', 'Oman', 'Active', '{SOHAR,"NHAVA SHEVA"}'),
  ('00000000-0000-4000-8000-0000000000a2', :K, 'Test Jebel Ali Agency', 'TJA', 'United Arab Emirates', 'Active', '{"JEBEL ALI"}'),
  ('00000000-0000-4000-8000-0000000000a3', :K, 'Test India Agency', 'TIA', 'India', 'Active', '{MUNDRA}');
insert into public.bookings (id, tenant_id, booking_ref, module, direction, cross_trade, pol, pod, booking_date, etd, freight_terms, container_type, container_qty, origin_agent_id, pod_agent_id) values
  ('00000000-0000-4000-8000-0000000000b1', :K, 'TOWN-IMP', 'nvocc', 'Import', false, 'SOHAR', 'NHAVA SHEVA', '2026-10-05', '2031-03-05', 'Prepaid', '20GP', 2, '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-0000000000b2', :K, 'TOWN-EXP', 'nvocc', 'Export', false, 'MUNDRA PORT SEZ', 'JEBEL ALI', '2026-10-06', '2031-03-06', 'Collect', '40HC', 1, '00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-0000000000b3', :K, 'TOWN-X', 'nvocc', 'Export', true, 'SOHAR', 'JEBEL ALI', '2026-10-07', '2031-03-07', 'Collect', '20GP', 1, '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-0000000000b4', :K, 'TOWN-NONE', 'nvocc', 'Export', true, 'SOHAR', 'JEBEL ALI', '2026-10-08', null, 'Collect', '20GP', 1, null, null),
  ('00000000-0000-4000-8000-0000000000b5', :K, 'TOWN-NOIMP', 'nvocc', 'Import', false, 'JEBEL ALI', 'NHAVA SHEVA', '2026-10-09', null, 'Collect', '20GP', 1, '00000000-0000-4000-8000-0000000000a2', null);
insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values
  (:K, '00000000-0000-4000-8000-0000000000b1', 'Ocean freight', 'sell', 1000, 'USD'), (:K, '00000000-0000-4000-8000-0000000000b2', 'Ocean freight', 'sell', 800, 'USD'), (:K, '00000000-0000-4000-8000-0000000000b3', 'Ocean freight', 'sell', 500, 'USD');
create temp table k (name text primary key, id uuid); grant all on k to authenticated;
create or replace function pg_temp.id(n text) returns uuid language sql as $$ select id from k where name = n $$;
create or replace function pg_temp.sheet(n text) returns text language sql as $$ select string_agg(b.booking_ref || ' ' || l.charge || ' ' || coalesce('+' || l.kinetic_due, '-' || l.agent_due, 'red'), ', ' order by b.booking_ref, l.kind, l.charge) from public.kl_settlement_lines l join public.bookings b on b.id = l.booking_id where l.settlement_id = pg_temp.id(n) and not l.removed $$;

-- 3. agreements: abroad yes, at our own ports never
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.eq('Siddharth reads the list', (select string_agg(x ->> 'name', ', ' order by x ->> 'name') from jsonb_array_elements(public.kl_own_port_list()) x where (x ->> 'live')::boolean), 'Mundra, Nhava Sheva');
select pg_temp.no($q$select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a3","port":"NHAVA SHEVA","valid_from":"2026-01-01"}')$q$, 'We are the agent at Nhava Sheva ourselves');
select pg_temp.no($q$select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a3","port":"Mundra Port SEZ","valid_from":"2026-01-01","valid_to":"2026-02-01"}')$q$, 'We are the agent at Mundra ourselves');
insert into k select 'sohar', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"SOHAR","valid_from":"2026-01-01","commission_basis":"per_box","commission_value":5,"commission_scope":"all_port_bookings",
  "charges":[{"direction":"Import","charge_name":"THC","rate_20":60,"rate_40":90,"kinetic_share_pct":20,"agent_share_pct":30,"port_share_pct":50},{"direction":"Import","charge_name":"BL fee","rate_bl":50,"kinetic_share_pct":50,"agent_share_pct":50},
             {"direction":"Export","charge_name":"DO fee","rate_bl":999,"kinetic_share_pct":60,"agent_share_pct":40}]}');
insert into k select 'jea', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a2","port":"JEBEL ALI","valid_from":"2026-01-01","commission_basis":"pct_ocean_freight","commission_value":2.5,"commission_scope":"all_port_bookings",
  "charges":[{"direction":"Export","charge_name":"THC","rate_20":100,"rate_40":150,"kinetic_share_pct":20,"agent_share_pct":30,"port_share_pct":50},{"direction":"Export","charge_name":"DO fee","rate_bl":75,"kinetic_share_pct":60,"agent_share_pct":40},
             {"direction":"Import","charge_name":"BL fee","rate_bl":40,"kinetic_share_pct":50,"agent_share_pct":50}]}');
select public.kl_agreement_activate(pg_temp.id('sohar')); select public.kl_agreement_activate(pg_temp.id('jea'));

-- 4. the SOA by hand
insert into k select 's1', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-10-01'); select public.kl_settlement_build(pg_temp.id('s1'));
insert into k select 's2', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a2', '2026-10-01'); select public.kl_settlement_build(pg_temp.id('s2'));
insert into k select 's3', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a3', '2026-10-01'); select public.kl_settlement_build(pg_temp.id('s3'));
-- Sohar. Import Prepaid, 2 x 20': he collected freight 1000 (all ours), THC 2 x 60 = 120 (20% = 24), BL fee 50 (50% = 25); commission 2 x 5 = 10.  1000 + 24 + 25 - 10 = 1039
--        Cross trade, 1 x 20', cargo leaves his port: THC 60 (12), BL fee 50 (25), commission 5; the freight is collected at the other end.            12 + 25 - 5 = 32
select pg_temp.eq('Sohar agent', pg_temp.sheet('s1'), 'TOWN-IMP Commission -10.00, TOWN-IMP Freight +1000.00, TOWN-IMP BL fee +25.00, TOWN-IMP THC +24.00, TOWN-X Commission -5.00, TOWN-X BL fee +25.00, TOWN-X THC +12.00');
select pg_temp.eq('Sohar agent owes 1039 + 32', (public.kl_settlement_balance(pg_temp.id('s1')) ->> 'net')::numeric, 1071.00);
-- Jebel Ali. Export Collect, 1 x 40': freight 800, THC 150 (30), DO fee 75 (45), commission 2.5% of 800 = 20.   800 + 30 + 45 - 20 = 855
--        Cross trade Collect, 1 x 20', cargo arrives: freight 500, THC 100 (20), DO fee 75 (45), commission 12.50.   500 + 20 + 45 - 12.50 = 552.50
--        TOWN-NOIMP, Import Collect: freight raised here, BL fee 40 (20), no ocean freight rate typed: commission red
select pg_temp.eq('Jebel Ali agent', pg_temp.sheet('s2'), 'TOWN-EXP Commission -20.00, TOWN-EXP Freight +800.00, TOWN-EXP DO fee +45.00, TOWN-EXP THC +30.00, TOWN-NOIMP Commission red, TOWN-NOIMP BL fee +20.00, TOWN-X Commission -12.50, TOWN-X Freight +500.00, TOWN-X DO fee +45.00, TOWN-X THC +20.00');
select pg_temp.eq('Jebel Ali agent owes 855 + 552.50 + 20', (public.kl_settlement_balance(pg_temp.id('s2')) ->> 'net')::numeric, 1427.50);
select pg_temp.eq('an outside agent typed at Nhava Sheva and Mundra has nothing, not even a red line', (select count(*) from public.kl_settlement_lines where settlement_id = pg_temp.id('s3')), 0::bigint);
select pg_temp.eq('and no red note asks for his SOA', (select count(*) from public.kl_agents_unsettled('00000000-0000-4000-8000-0000000000a3')), 0::bigint);
-- agent missing: both ends of the cross trade, never the Indian end
select pg_temp.eq('missing at Sohar', (select string_agg(x ->> 'ref' || ' ' || (x ->> 'end'), ', ') from jsonb_array_elements(public.kl_settlement_sheet(pg_temp.id('s1')) -> 'no_agent') x where x ->> 'ref' like 'TOWN%'), 'TOWN-NONE POL');
select pg_temp.eq('missing at Jebel Ali', (select string_agg(x ->> 'ref' || ' ' || (x ->> 'end'), ', ') from jsonb_array_elements(public.kl_settlement_sheet(pg_temp.id('s2')) -> 'no_agent') x where x ->> 'ref' like 'TOWN%'), 'TOWN-NONE POD');
select pg_temp.back();
select pg_temp.eq('nowhere is an agent missing at a port of ours', (select count(*) from public._kl_soa_bookings(:K, null) x where public._kl_we_are_agent_on(:K, x.port, x.day)), 0::bigint);
select pg_temp.eq('but he is asked at the other end of the same bookings', (select count(*) > 0 from public._kl_soa_bookings(:K, null) x where x.port ~* 'jebel|sohar'), true);
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.no($q$select public.kl_booking_agent_set('00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000a3', 'POD')$q$, 'We are the agent at the POD');
select public.kl_booking_agent_set('00000000-0000-4000-8000-0000000000b4', '00000000-0000-4000-8000-0000000000a1', 'POL');

-- 5. the month's money. Locals on the import: THC 10,000 + DO charges 5,000 + 2,000 less a credit note of 1,000 = 16,000 rupees, all ours, the "agent's" 30% with it.
--    Left out: ocean freight and detention on the same invoice, a cancelled invoice, and the locals of the cross trade, where we have no port
select pg_temp.back();
set local session_replication_role = replica; -- as the invoices brought in from before: no approval round here
insert into public.invoices (id, tenant_id, series, type, doc_kind, status, booking_id, party_name, invoice_date, currency, made_in_erp) values
  ('00000000-0000-4000-8000-0000000000c1', :K, 'TEST', 'AR', 'Tax Invoice', 'Draft', '00000000-0000-4000-8000-0000000000b1', 'Test', '2031-03-10', 'INR', false),
  ('00000000-0000-4000-8000-0000000000c2', :K, 'TEST', 'AR', 'Credit Note', 'Draft', '00000000-0000-4000-8000-0000000000b1', 'Test', '2031-03-11', 'INR', false),
  ('00000000-0000-4000-8000-0000000000c3', :K, 'TEST', 'AR', 'Tax Invoice', 'Cancelled', '00000000-0000-4000-8000-0000000000b1', 'Test', '2031-03-11', 'INR', false),
  ('00000000-0000-4000-8000-0000000000c4', :K, 'TEST', 'AR', 'Tax Invoice', 'Draft', '00000000-0000-4000-8000-0000000000b3', 'Test', '2031-03-11', 'INR', false);
insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, currency, ex_rate, taxable_amount, non_taxable_amount) values
  (:K, '00000000-0000-4000-8000-0000000000c1', 1, 'Terminal Handling Charges', 1, 10000, 'INR', 1, 10000, 0), (:K, '00000000-0000-4000-8000-0000000000c1', 2, 'Delivery Order Charges', 1, 5000, 'INR', 1, 5000, 0),
  (:K, '00000000-0000-4000-8000-0000000000c1', 3, 'TOLL CHARGES', 1, 2000, 'INR', 1, 0, 2000), (:K, '00000000-0000-4000-8000-0000000000c1', 4, 'Ocean Freight Charges', 1, 90000, 'INR', 1, 90000, 0),
  (:K, '00000000-0000-4000-8000-0000000000c1', 5, 'Detention Charges', 1, 7000, 'INR', 1, 7000, 0), (:K, '00000000-0000-4000-8000-0000000000c2', 1, 'Terminal Handling Charges', 1, 1000, 'INR', 1, 1000, 0),
  (:K, '00000000-0000-4000-8000-0000000000c3', 1, 'Terminal Handling Charges', 1, 4000, 'INR', 1, 4000, 0), (:K, '00000000-0000-4000-8000-0000000000c4', 1, 'Terminal Handling Charges', 1, 3000, 'INR', 1, 3000, 0);
set local session_replication_role = origin;
-- the port's part is what the surveyor bills for our boxes: 6,000
insert into public.kl_port_invoices (id, tenant_id, vendor, invoice_no, inv_date, taxable, total, our_taxable, our_gst, our_total, split_method, currency) values ('00000000-0000-4000-8000-0000000000e1', :K, 'Sample Surveyors', 'OWN/1', '2031-03-12', 6000, 6000, 6000, 0, 6000, 'equal', 'INR');
insert into public.kl_port_invoice_lines (tenant_id, port_invoice_id, sort, booking_id, container_no, amount) values (:K, '00000000-0000-4000-8000-0000000000e1', 1, '00000000-0000-4000-8000-0000000000b1', 'TEST0000001', 6000);
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
select pg_temp.eq('rupees: 16,000 - 6,000', (select string_agg(line || ' ' || round(amount, 2), ', ') filter (where amount <> 0) from public.kl_home_money('2031-03-01') where section = 'month' and currency = 'INR'),
  'Local charges we billed at our ports, all ours 16000.00, Port charges (our containers) 6000.00, Profit 10000.00');
-- dollars: sell 2300; our share abroad 24 + 25 + 12 + 25 + 30 + 45 + 20 + 45 = 226; commission 10 + 5 + 20 + 12.50 = 47.50; freight is not added twice.  2300 + 226 - 47.50 = 2478.50
select pg_temp.eq('dollars', (select string_agg(line || ' ' || round(amount, 2), ', ') filter (where amount <> 0) from public.kl_home_money('2031-03-01') where section = 'month' and currency = 'USD'),
  'Sell 2300.00, Agency commission 47.50, Our share of agents'' collections 226.00, Profit 2478.50');

-- 6. an Admin changes the list; the older months keep what was true then
select pg_temp.back();
insert into public.sea_ports (id, tenant_id, name, code, country) values ('00000000-0000-4000-8000-0000000000f1', :K, 'Testport (Old Test)', 'XXTST', 'Oman');
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty, origin_agent_id) values
  ('00000000-0000-4000-8000-0000000000b6', :K, 'TOWN-T1', 'nvocc', 'Import', 'TESTPORT', 'MUNDRA', '2026-10-10', 'Collect', '20GP', 1, '00000000-0000-4000-8000-0000000000a1'),
  ('00000000-0000-4000-8000-0000000000b7', :K, 'TOWN-T2', 'nvocc', 'Import', 'TESTPORT', 'MUNDRA', '2026-11-10', 'Collect', '20GP', 1, '00000000-0000-4000-8000-0000000000a1');
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2');
insert into k select 'tp', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"TESTPORT","valid_from":"2026-01-01","charges":[{"direction":"Import","charge_name":"BL fee","rate_bl":30,"kinetic_share_pct":50,"agent_share_pct":50}]}');
insert into k select 'late', public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a2","port":"OLD TEST","valid_from":"2026-01-01"}');
select public.kl_agreement_activate(pg_temp.id('tp'));
select pg_temp.no($q$select public.kl_own_port_add('00000000-0000-4000-8000-0000000000f1', '2026-11-01')$q$, 'An outside agent has an agreement at Testport');
select public.kl_agreement_end(pg_temp.id('tp'), '2026-10-31', 'We take over');
select pg_temp.no($q$select public.kl_own_port_add('00000000-0000-4000-8000-0000000000f1', null)$q$, 'An outside agent has an agreement at Testport');
insert into k select 'own', public.kl_own_port_add('00000000-0000-4000-8000-0000000000f1', '2026-11-01');
select pg_temp.no($q$select public.kl_own_port_add('00000000-0000-4000-8000-0000000000f1', '2026-12-01')$q$, 'on the list already');
select pg_temp.no($q$select public.kl_own_port_add((select port_id from (select (x ->> 'port_id')::uuid port_id from jsonb_array_elements(public.kl_own_port_list()) x where x ->> 'code' = 'INNSA') z))$q$, 'on the list already');
select pg_temp.no($q$select public.kl_own_port_add('00000000-0000-4000-8000-0000000000a1')$q$, 'port master');
select pg_temp.no(format('select public.kl_agreement_activate(%L)', pg_temp.id('late')), 'We are the agent at Testport');
select public.kl_settlement_build(pg_temp.id('s1'));
select pg_temp.eq('October still belongs to the agent', (select kinetic_due from public.kl_settlement_lines where settlement_id = pg_temp.id('s1') and booking_id = '00000000-0000-4000-8000-0000000000b6' and charge = 'BL fee'), 15.00);
insert into k select 's1n', public.kl_settlement_open('00000000-0000-4000-8000-0000000000a1', '2026-11-01'); select public.kl_settlement_build(pg_temp.id('s1n'));
select pg_temp.eq('November is ours', (select count(*) from public.kl_settlement_lines where settlement_id = pg_temp.id('s1n') and booking_id = '00000000-0000-4000-8000-0000000000b7'), 0::bigint);
select pg_temp.no(format('select public.kl_own_port_end(%L, ''2026-11-30'', '' '')', pg_temp.id('own')), 'reason');
select public.kl_own_port_end(pg_temp.id('own'), '2026-11-30', 'Given to an agent again');
select pg_temp.no(format('select public.kl_own_port_end(%L, ''2026-11-30'', ''x'')', pg_temp.id('own')), 'end date already');
select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"TESTPORT","valid_from":"2026-12-01"}');
select pg_temp.no($q$select public.kl_agreement_save('{"agent_id":"00000000-0000-4000-8000-0000000000a1","port":"TESTPORT","valid_from":"2026-11-15"}')$q$, 'from 01/11/2026 until 30/11/2026');
select pg_temp.eq('who and why stay on the list', (select concat_ws(' ', (x ->> 'live'), x ->> 'reason', (x ->> 'ended_by') = (x ->> 'added_by')) from jsonb_array_elements(public.kl_own_port_list()) x where x ->> 'code' = 'XXTST'), 'false Given to an agent again t');
select pg_temp.back();
select pg_temp.eq('and in the history', (select count(*) from public.audit_log where table_name = 'kl_own_ports' and record_id = pg_temp.id('own')), 2::bigint);

-- 7. confirming a booking: the agent at the end that is not ours is asked, and he alone
create or replace function pg_temp.asks(o text, d uuid, l text, p text) returns boolean language plpgsql as $$ begin
  begin
    update public.bookings set origin_agent_id = o, pod_agent_id = d, destination_agent_id = null, pol = l, pod = p, direction = case when l = 'MUNDRA' then 'Export' else 'Import' end, workflow_status = 'Booked' where id = '00000000-0000-4000-8000-0000000000b5';
    update public.bookings set workflow_status = 'Sailed' where id = '00000000-0000-4000-8000-0000000000b5';
  exception when others then if sqlerrm like '%Missing: %' then return sqlerrm like '%an agent%'; end if; raise; end;
  return false; end $$;
select pg_temp.eq('import with the POL agent', pg_temp.asks('00000000-0000-4000-8000-0000000000a2', null, 'JEBEL ALI', 'NHAVA SHEVA'), false);
select pg_temp.eq('import with an agent only at Nhava Sheva', pg_temp.asks(null, '00000000-0000-4000-8000-0000000000a3', 'JEBEL ALI', 'NHAVA SHEVA'), true);
select pg_temp.eq('export without the POD agent', pg_temp.asks('00000000-0000-4000-8000-0000000000a3', null, 'MUNDRA', 'JEBEL ALI'), true);
select pg_temp.eq('export with the POD agent', pg_temp.asks(null, '00000000-0000-4000-8000-0000000000a2', 'MUNDRA', 'JEBEL ALI'), false);
select pg_temp.eq('Mundra to Nhava Sheva: nobody to ask', pg_temp.asks(null, null, 'MUNDRA', 'NHAVA SHEVA'), false);

-- 8. the agent on the portal, staff, and another company
create temp table pu as select m.user_id id from public.memberships m join public.profiles p on p.id = m.user_id where p.name = 'TEST ops' and m.tenant_id = :K; grant all on pu to authenticated;
update public.memberships set role = 'agent' where user_id = (select id from pu); update public.profiles set role = 'agent', status = 'Active' where id = (select id from pu);
insert into public.portal_accounts (user_id, tenant_id, kind, agent_id) select id, :K, 'agent', '00000000-0000-4000-8000-0000000000a1' from pu;
select pg_temp.become((select id from pu));
select pg_temp.eq('portal: Nhava Sheva on his page is not his port', (select array_to_string(ports, ',') from public.kl_portal_me()), 'SOHAR');
select pg_temp.eq('portal: our boxes standing at our ports without a booking are not shown to him', (select count(*) from public.kl_agent_boxes_at_my_port() where port ~* 'nhava|mundra' and booking_id is null), 0::bigint);
select pg_temp.eq('portal: no list', public.kl_own_port_list(), '[]'::jsonb);
do $$ declare u uuid; begin
  foreach u in array array['be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
    perform pg_temp.become(u);
    perform pg_temp.eq('staff read the list', jsonb_array_length(public.kl_own_port_list()), 3);
    perform pg_temp.no('select public.kl_own_port_add(''00000000-0000-4000-8000-0000000000f1'')', 'Admins only');
    perform pg_temp.no('select public.kl_own_port_end(''00000000-0000-4000-8000-0000000000f1'', current_date, ''x'')', 'Admins only');
    perform pg_temp.no('select * from public.kl_own_ports', 'permission denied');
    perform pg_temp.no('select public._kl_we_are_agent(''MUNDRA'')', 'permission denied');
    perform pg_temp.no('select * from public.kl_home_money(''2031-03-01'')', 'Not allowed');
  end loop; end $$;
select pg_temp.become('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '1aca8f16-a17c-4a99-96a9-a67302d0a430');
select pg_temp.eq('RKS: no list', public.kl_own_port_list(), '[]'::jsonb);
select pg_temp.no('select public.kl_own_port_add(''00000000-0000-4000-8000-0000000000f1'')', 'Kinetic');
select pg_temp.back();
rollback;
\echo 'ports where we are the agent: all passed'
