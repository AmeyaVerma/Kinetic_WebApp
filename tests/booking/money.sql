-- SQL 4089 (kr/164): the Money page: purchase invoices, Outstanding and the agent SOA net. Admins only. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('pp', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000012' \gset
select set_config('t.ag', s.agent_ref::text, true) from public.ff_shipments s where s.id = pg_temp.id('pp');
select pg_temp.yes('the test booking has an agent', current_setting('t.ag') <> '');
set local session_replication_role = replica;
delete from public.ff_containers where ff_shipment_id in (pg_temp.id('ff'), pg_temp.id('pp')); delete from public.soa_agent_extras where tenant_id = pg_temp.co('rks'); delete from public.soa_months where tenant_id = pg_temp.co('rks');
delete from public.ff_agent_rates where tenant_id = pg_temp.co('rks'); delete from public.sales_purchase_docs where tenant_id = pg_temp.co('rks');
update public.ff_shipments set number_of_containers = '10', size_of_container = '20GP', container_type = null, agent_ref = current_setting('t.ag')::uuid, workflow_status = 'Booked', on_hold = false, mbl_freight_terms = 'Collect' where id in (pg_temp.id('ff'), pg_temp.id('pp'));
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, line_paid_rate, saved_qty) values
  (pg_temp.co('rks'), pg_temp.id('ff'), '20GP', 'USD', 1300, 1000, 25, 1025, 10), (pg_temp.co('rks'), pg_temp.id('pp'), '20GP', 'USD', 1300, 100, 30, 130, 10);
insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, party_name, doc_date, due_date, status, currency, exchange_rate, total, balance, sub_total, match_text, ff_shipment_id, match_state) values
  (pg_temp.co('rks'), 'bill', 'TEST-B1', 'TESTMSC00000001', 'TEST Line', current_date - 5, current_date + 10, 'open', 'USD', 80, 1000, 250, 1000, 'Ocean Freight', pg_temp.id('ff'), 'auto'),
  (pg_temp.co('rks'), 'bill', 'TEST-B2', 'TESTVOID0000002', 'TEST Line', current_date - 5, null, 'void', 'INR', 1, 500, 500, 500, '', null, 'none');
insert into public.sales_purchase_docs (id, tenant_id, ff_shipment_id, path, file_name, vendor, vendor_invoice_no, kind, inv_date, inv_currency, inv_total, inv_taxable, inv_read, uploaded_by, uploaded_by_name) values
  (gen_random_uuid(), pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/1', 'TEST 1.pdf', 'TEST Line', 'TESTMSC00000001', 'freight', current_date - 5, 'USD', 1000, 1000, '{}', (select id from people_ where who = 'chi'), 'TEST'),
  (gen_random_uuid(), pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/2', 'TEST 2.pdf', 'TEST Line', 'TESTLOC00000009', 'local', current_date - 3, 'INR', 11800, 10000, '{}', (select id from people_ where who = 'chi'), 'TEST'),
  (gen_random_uuid(), pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/3', 'TEST 3.pdf', 'TEST Line', 'TESTLOC-0000-0009', 'local', current_date - 3, 'INR', 11800, 10000, '{}', (select id from people_ where who = 'chi'), 'TEST'),
  (gen_random_uuid(), pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/4', 'TEST 4.pdf', 'TEST Line', null, 'local', null, null, null, null, null, (select id from people_ where who = 'chi'), 'TEST');
set local session_replication_role = origin;

select pg_temp.be('sud', 'rks'); select pg_temp.no('select public.money_figures(current_date)', 'for Admins'); select pg_temp.no('select public.agent_soa_net()', 'for Admins');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no('select public.money_figures(current_date)', 'for Admins'); select pg_temp.no('select public.agent_soa_net()', 'for Admins');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select public.money_figures(current_date)', 'for Admins');
select pg_temp.be('capt', 'rks');
select pg_temp.no('select public.money_figures(null)', 'Choose a period');
select pg_temp.eq('a bill in Zoho and its file count once, the same file twice counts once, void is out',
  (select string_agg(concat_ws(' ', x ->> 'no', x ->> 'kind', (x ->> 'inr')::numeric::int, (x ->> 'bal')::numeric::int), ', ' order by x ->> 'no' desc) from jsonb_array_elements(public.money_figures(current_date - 40) -> 'bills') x where x ->> 'party' = 'TEST Line'),
  'TESTMSC00000001 freight 80000 20000, TESTLOC00000009 local 11800 11800');
select pg_temp.eq('a file that could not be read is counted as unread', (public.money_figures(current_date - 40) ->> 'unread')::int, 1);
select pg_temp.eq('both Collect: rebates of both', concat_ws(' ', (x ->> 'credit')::numeric::int, (x ->> 'paid')::numeric::int, (x ->> 'net')::numeric::int), '550 0 550') from public.agent_soa_net() x;
select pg_temp.back(); set local session_replication_role = replica; update public.ff_shipments set mbl_freight_terms = 'Prepaid' where id = pg_temp.id('pp'); set local session_replication_role = origin;
select pg_temp.be('seema', 'rks');
select pg_temp.eq('Prepaid: no rebate, the agent paid the buy', concat_ws(' ', (x ->> 'credit')::numeric::int, (x ->> 'paid')::numeric::int, (x ->> 'net')::numeric::int), '250 1000 -750') from public.agent_soa_net() x;
select pg_temp.back(); set local session_replication_role = replica;
insert into public.soa_agent_extras (tenant_id, agent_id, month, kind, ff_shipment_id, narration, currency, amount) values (pg_temp.co('rks'), current_setting('t.ag')::uuid, date_trunc('month', current_date), 'Paid to agent', pg_temp.id('pp'), 'TEST', 'USD', 900);
update public.ff_shipments set mbl_freight_terms = null, freight_terms = null where id = pg_temp.id('ff'); set local session_replication_role = origin;
select pg_temp.be('seema', 'rks');
select pg_temp.eq('an amount typed on the SOA takes the place of the buy; no MBL terms is told', concat_ws(' ', (x ->> 'credit')::numeric::int, (x ->> 'paid')::numeric::int, (x ->> 'blank')::numeric::int), '250 900 250') from public.agent_soa_net() x;
select pg_temp.be('seema', 'kinetic'); select pg_temp.yes('Kinetic reads its own', not (public.money_figures(current_date - 40)::text like '%TEST Line%') and public.agent_soa_net() ? 'net');
select pg_temp.back();
rollback;
