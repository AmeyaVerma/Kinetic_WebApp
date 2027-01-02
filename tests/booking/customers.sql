-- SQL 4086 (kr/161): the Customers page's own figures: payment days, incentive, Outstanding, credit limit and credit days. Admins only. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('cust', gen_random_uuid()) \gset
select pg_temp.keep('kcust', gen_random_uuid()) \gset
set local session_replication_role = replica;
insert into public.parties (id, tenant_id, display_name, legal_name, code) values (pg_temp.id('cust'), pg_temp.co('rks'), 'TEST-Customer Figures', 'TEST-Customer Figures', 'TESTCF1'), (pg_temp.id('kcust'), pg_temp.co('kinetic'), 'TEST-Kinetic One', 'TEST-Kinetic One', 'TESTCF2');
delete from public.ff_containers where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff'); delete from public.incentive_payments where ff_shipment_id = pg_temp.id('ff'); delete from public.invoices where ff_shipment_id = pg_temp.id('ff');
update public.ff_shipments set booking_party_id = pg_temp.id('cust'), customer_name = 'TEST-Customer Figures', number_of_containers = '10', size_of_container = '20GP', container_type = null, closed_at = null where id = pg_temp.id('ff');
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, incentive_rate, buy_rate, rebate_rate, line_paid_rate, saved_qty) values (pg_temp.co('rks'), pg_temp.id('ff'), '20GP', 'USD', 1300, 100, 1000, 25, 1025, 10);
-- A: proforma 1 Dec, tax invoice 11 Dec, paid in two parts, the last on 21 Dec = 20 days. B: dated before it was made, paid 9 days later. C: half paid, so not counted. D: receipt taken back
select pg_temp.inv('A', 'rks', null, pg_temp.id('ff'), 100, 'TEST-Customer Figures', 'Tax Invoice', 'freight', '2026-12-11') \gset
select pg_temp.inv('B', 'rks', null, pg_temp.id('ff'), 100, 'Test  Customer figures', 'Tax Invoice', 'local', '2026-12-01') \gset
select pg_temp.inv('C', 'rks', null, pg_temp.id('ff'), 1000, 'TEST-Customer Figures', 'Tax Invoice', 'local', '2026-12-01') \gset
update public.invoices set party_id = pg_temp.id('cust') where id in (pg_temp.id('A'), pg_temp.id('C')); update public.invoices set party_id = null, paid_approved_by = 'TEST', paid_at = '2026-12-12 10:00+05:30' where id = pg_temp.id('B');
update public.invoices set proforma_no = 'PFTEST', created_at = '2026-12-01 10:00+05:30', paid_approved_by = 'TEST', paid_at = '2026-12-22 10:00+05:30' where id = pg_temp.id('A'); update public.invoices set created_at = '2026-12-10 10:00+05:30' where id in (pg_temp.id('B'), pg_temp.id('C'));
insert into public.invoice_receipts (tenant_id, invoice_id, currency, amount, received_on, mode, reference, proof_path, voided_at) values
 (pg_temp.co('rks'), pg_temp.id('A'), 'INR', 50, '2026-12-15', 'Cash', 'T1', 'TEST/a', null), (pg_temp.co('rks'), pg_temp.id('A'), 'INR', 50, '2026-12-21', 'Cash', 'T2', 'TEST/b', null), (pg_temp.co('rks'), pg_temp.id('A'), 'INR', 50, '2026-12-28', 'Cash', 'T3', 'TEST/c', now()),
 (pg_temp.co('rks'), pg_temp.id('B'), 'INR', 100, '2026-12-10', 'Cash', 'T4', 'TEST/d', null), (pg_temp.co('rks'), pg_temp.id('C'), 'INR', 10, '2026-12-05', 'Cash', 'T5', 'TEST/e', null);
set local session_replication_role = origin;
create function pg_temp.cu() returns jsonb language sql as $$ select public.customer_figures('2026-04-01') $$;
create function pg_temp.one(d jsonb, l text, k text, v text) returns jsonb language sql as $$ select x from jsonb_array_elements(d -> l) x where x ->> k = v $$;

select pg_temp.be('sud', 'rks');
select pg_temp.no('select pg_temp.cu()', 'for Admins');
select pg_temp.no(format('select public.customer_terms_save(%L)', jsonb_build_array(jsonb_build_object('party', pg_temp.id('cust'), 'limit', 1, 'days', 1))), 'for Admins');
select pg_temp.no($$select public._party_by_name(public.auth_tenant_id(), 'x')$$, 'permission denied');
select pg_temp.be('sid', 'fedrex');
select pg_temp.no('select pg_temp.cu()', 'for Admins');

select pg_temp.be('capt', 'rks');
create temp table a_ as select pg_temp.cu() d;
select pg_temp.eq('A: proforma day to the last receipt, the voided one left out', pg_temp.one(d, 'pays', 'id', pg_temp.id('A')::text) ->> 'days', '20') from a_;
select pg_temp.eq('B: from the date of the invoice; no link, so by the exact name', (pg_temp.one(d, 'pays', 'id', pg_temp.id('B')::text) ->> 'days') || ' ' || (pg_temp.one(d, 'pays', 'id', pg_temp.id('B')::text) ->> 'cid'), '9 ' || pg_temp.id('cust')) from a_;
select pg_temp.eq('C: not paid in full, not counted', pg_temp.one(d, 'pays', 'id', pg_temp.id('C')::text), null::jsonb) from a_;
select pg_temp.eq('incentive waits for the closing', (pg_temp.one(d, 'incentives', 'id', pg_temp.id('ff')::text) ->> 'amt')::numeric || ' ' || coalesce(pg_temp.one(d, 'incentives', 'id', pg_temp.id('ff')::text) ->> 'closed', 'open'), '1000 open') from a_;
select pg_temp.back(); grant all on a_ to authenticated; update public.ff_shipments set closed_at = '2026-12-22 10:00+05:30' where id = pg_temp.id('ff'); select pg_temp.be('capt', 'rks');
select public.incentive_mark_paid(pg_temp.id('ff'), null, '2026-12-24', 'Credit note');
delete from a_; insert into a_ select pg_temp.cu();
select pg_temp.eq('incentive paid after closing', (pg_temp.one(d, 'incentives', 'id', pg_temp.id('ff')::text) ->> 'closed') || ' ' || (pg_temp.one(d, 'incentives', 'id', pg_temp.id('ff')::text) ->> 'paid_on'), '2026-12-22 2026-12-24') from a_;
select pg_temp.yes('Outstanding has no group company', not exists (select 1 from jsonb_array_elements(d -> 'owed') o where o ->> 'party' ~* '^(kinetic|rks|fedrex)\y')) from a_;
select pg_temp.eq('no limit yet', pg_temp.one(d, 'terms', 'id', pg_temp.id('cust')::text) ->> 'limit', null::text) from a_;

select pg_temp.eq('limit and days saved', public.customer_terms_save(jsonb_build_array(jsonb_build_object('party', pg_temp.id('cust'), 'limit', '500000', 'days', '30'))), 1);
select pg_temp.eq('read back', (select (x ->> 'limit')::numeric::int || ' ' || (x ->> 'days') || ' ' || (x ->> 'by') from (select pg_temp.one(pg_temp.cu(), 'terms', 'id', pg_temp.id('cust')::text) x) q), (select '500000 30 ' || name from public.profiles where id = auth.uid()));
select pg_temp.back(); select pg_temp.eq('the limit that can stop a booking is not touched', (select count(*) from public.customer_accounts where party_id = pg_temp.id('cust') and credit_limit > 0), 0::bigint); select pg_temp.be('sid', 'rks');
select pg_temp.no(format('select public.customer_terms_save(%L)', jsonb_build_array(jsonb_build_object('party', pg_temp.id('cust'), 'limit', 9, 'days', 9), jsonb_build_object('party', pg_temp.id('cust'), 'limit', 9, 'days', 400))), 'from 0 to 365');
select pg_temp.no(format('select public.customer_terms_save(%L)', jsonb_build_array(jsonb_build_object('party', pg_temp.id('cust'), 'limit', -1, 'days', 9))), 'less than zero');
select pg_temp.no(format('select public.customer_terms_save(%L)', jsonb_build_array(jsonb_build_object('party', pg_temp.id('kcust'), 'limit', 1, 'days', 1))), 'does not exist in the master');
select pg_temp.eq('a refused save changes nothing', pg_temp.one(pg_temp.cu(), 'terms', 'id', pg_temp.id('cust')::text) ->> 'days', '30');
select public.customer_terms_save(jsonb_build_array(jsonb_build_object('party', pg_temp.id('cust'), 'limit', '', 'days', '')));
select pg_temp.eq('both taken away', (select coalesce(x ->> 'limit', '-') || coalesce(x ->> 'days', '-') from (select pg_temp.one(pg_temp.cu(), 'terms', 'id', pg_temp.id('cust')::text) x) q), '--');
select pg_temp.no($$select public.customer_figures('2020-01-01')$$, 'last four years');
select pg_temp.be('sid', 'kinetic');
select pg_temp.yes('Kinetic reads only its own', not (pg_temp.cu()::text like '%TEST-Customer Figures%') and not (pg_temp.cu()::text like '%RKSF26%'));
rollback;
