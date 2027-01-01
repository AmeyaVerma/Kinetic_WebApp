-- SQL 4083 (kr/158): profit only from closed bookings, in the month closed; freight, local and ancillary apart; what waits in an open one never added. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
set local session_replication_role = replica;
delete from public.ff_containers where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff'); delete from public.sales_purchase_docs where ff_shipment_id = pg_temp.id('ff'); delete from public.invoices where ff_shipment_id = pg_temp.id('ff');
update public.zoho_books_docs set ff_shipment_id = null where ff_shipment_id = pg_temp.id('ff');
update public.ff_shipments set number_of_containers = '10', size_of_container = '20GP', container_type = null, closed_at = null, mbl_freight_terms = 'Collect' where id = pg_temp.id('ff');
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, incentive_rate, buy_rate, rebate_rate, line_paid_rate, saved_qty) values (pg_temp.co('rks'), pg_temp.id('ff'), '20GP', 'USD', 1300, 100, 1000, 25, 1025, 10);
delete from public.fx_rates where tenant_id = pg_temp.co('rks') and currency = 'USD' and rate_date between '2026-12-10' and '2026-12-12';
insert into public.fx_rates (tenant_id, currency, rate_date, rate_inr) values (pg_temp.co('rks'), 'USD', '2026-12-10', 80);
select pg_temp.inv('L', 'rks', null, pg_temp.id('ff'), 150000, 'TEST CUSTOMER', 'Tax Invoice', 'local', '2026-12-05') \gset
-- one line invoice: the sea freight is the buy; THC and the storage in USD are local purchases
insert into public.sales_purchase_docs (tenant_id, ff_shipment_id, path, file_name, vendor, vendor_invoice_no, uploaded_by, uploaded_by_name, kind, confirmed_at, inv_date, inv_currency, inv_taxable, inv_gst, inv_total, inv_read)
values (pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/cp.pdf', 'cp.pdf', 'TEST LINE', 'TEST-CP1', (select id from people_ where who = 'sud'), 'TEST', 'freight', now(), '2026-12-05', 'INR', 900000, 0, 900000,
  '{"text":"SEA FREIGHT TERMINAL HANDLING","charges":[{"name":"SEA FREIGHT","cur":"USD","inr":800000},{"name":"THC","cur":"INR","inr":90000},{"name":"Storage charge","cur":"USD","inr":10000}]}');
set local session_replication_role = origin;
create function pg_temp.cf() returns jsonb language sql as $$ select public.company_figures('2026-04-01') $$;
create function pg_temp.bk(d jsonb) returns jsonb language sql as $$ select x from jsonb_array_elements(d -> 'bookings') x where x ->> 'id' = pg_temp.id('ff')::text $$;

select pg_temp.be('sud', 'rks');
select pg_temp.no('select pg_temp.cf()', 'for Admins');
select pg_temp.no('select * from public.booking_profit_parts(pg_temp.id(''ff''))', 'for Admins');
select pg_temp.no('select * from public._book_profit(public.auth_tenant_id())', 'permission denied');
select pg_temp.no('select * from public._ff_local_bills(public.auth_tenant_id())', 'permission denied');
select pg_temp.no('select * from public._kl_nv_book_all(public.auth_tenant_id())', 'permission denied');

select pg_temp.be('capt', 'rks');
create temp table a_ as select pg_temp.bk(pg_temp.cf()) b; 
select pg_temp.yes('open: no profit, only what waits', not (b ? 'p') and (b -> 'w' ->> 'freight')::numeric > 0) from a_;
select pg_temp.eq('open: no profit on its own page', (select profit_inr from public.booking_profit_parts(pg_temp.id('ff'))), null::numeric);
select pg_temp.yes('open: Finance has none', (select (gp ->> 'inr')::numeric = 0 from public.fin_booking_profit(null, null, null, pg_temp.id('ff'))));
select pg_temp.back(); create temp table soa_ as select f.agent_ref a, count(*) n from public.ff_shipments f where f.id = pg_temp.id('ff') group by 1; grant all on a_, soa_ to authenticated;
update public.ff_shipments set closed_at = '2026-12-12 10:00+05:30' where id = pg_temp.id('ff');
select pg_temp.be('capt', 'rks');
delete from a_; insert into a_ select pg_temp.bk(pg_temp.cf());
select pg_temp.eq('closed on', b ->> 'closed', '2026-12-12') from a_;
select pg_temp.eq('freight = (1,300 - 100 - 1,000) x 10 x 80, the dollar of the day it closed', (b -> 'p' ->> 'freight')::numeric, 160000.00) from a_;
select pg_temp.eq('local = 1,50,000 - THC 90,000 - storage 10,000; the sea freight is not counted twice', (b -> 'p' ->> 'local')::numeric, 50000.00) from a_;
select pg_temp.yes('nothing waits any more', not (b ? 'w')) from a_;
select pg_temp.eq('the month is the month it closed', (select to_char(month, 'YYYY-MM') || ' ' || (gp ->> 'inr') from public.fin_profit_by_month('rks', '2026-12-01', '2026-12-31') where false union all select to_char(date_trunc('month', day), 'YYYY-MM') || ' ' || round(profit) from (select (b ->> 'closed')::date as day, (b -> 'p' ->> 'freight')::numeric + (b -> 'p' ->> 'local')::numeric profit from a_) q), '2026-12 210000');
select public.booking_rate_parts_save(pg_temp.id('ff'), null, '{"ancillary":500}');
select pg_temp.eq('ancillary on its own', (pg_temp.bk(pg_temp.cf()) -> 'p' ->> 'anc')::numeric, 40000.00);
select pg_temp.eq('the three parts are the profit, everywhere', (select profit_inr || ' ' || (select profit_inr from public.rks_booking_profit() where booking_id = pg_temp.id('ff')) || ' ' || (select gp ->> 'inr' from public.fin_booking_profit(null, null, null, pg_temp.id('ff'))) from public.booking_profit_parts(pg_temp.id('ff'))), '250000.00 250000.00 250000.00');
-- a local invoice that is not in: freight still counts, local is named
select pg_temp.back(); set local session_replication_role = replica; update public.sales_purchase_docs set inv_read = null, kind = 'freight', removed_at = now() where path = 'TEST/cp.pdf'; set local session_replication_role = origin; select pg_temp.be('sid', 'rks');
select pg_temp.eq('no line invoice: local is not counted and is named', (select (b -> 'p' ->> 'freight') || ' ' || coalesce(b -> 'p' ->> 'local', 'none') || ' ' || (b ->> 'lmiss') from (select pg_temp.bk(pg_temp.cf()) b) q), '160000.00 none ["Line local invoice"]');
-- the buy is taken out: in no figure
select pg_temp.back(); set local session_replication_role = replica; update public.ff_agent_rates set buy_rate = 0 where ff_shipment_id = pg_temp.id('ff'); set local session_replication_role = origin; select pg_temp.be('sid', 'rks');
select pg_temp.eq('closed without its buy: no figure, and named', (select coalesce(b ->> 'p', 'none') || ' ' || (b ->> 'missing') from (select pg_temp.bk(pg_temp.cf()) b) q), 'none ["Buy"]');
select pg_temp.no($$select public.company_figures('2020-01-01')$$, 'last four years');
-- the summary: an invoice counts once, group companies are marked, totals of receipts
create temp table c_ as select pg_temp.cf() c;
select pg_temp.eq('no invoice twice', (select count(*) - count(distinct i ->> 'id') from c_, jsonb_array_elements(c -> 'invoices') i), 0::bigint);
select pg_temp.eq('no Zoho copy of an ERP invoice', (select count(*) from c_, jsonb_array_elements(c -> 'invoices') z, jsonb_array_elements(c -> 'invoices') e where (z ->> 'z')::boolean and not (e ->> 'z')::boolean and z ->> 'no' = e ->> 'no'), 0::bigint);
select pg_temp.back();
select pg_temp.eq('receipts as they were entered', (select sum((r ->> 'inr')::numeric) from c_, jsonb_array_elements(c -> 'receipts') r), (select sum(r.amount) from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id where i.tenant_id = pg_temp.co('rks') and r.voided_at is null and i.deleted_at is null and r.received_on >= '2026-04-01' and coalesce(i.currency, 'INR') = 'INR'));
select pg_temp.be('sid', 'kinetic');
select pg_temp.yes('Kinetic has freight and NVOCC, nothing of RKS', bool_or((x ->> 'nv')::boolean) and bool_or(not (x ->> 'nv')::boolean) and not bool_or(x ->> 'ref' like 'RKS%')) from jsonb_array_elements(pg_temp.cf() -> 'bookings') x;
select pg_temp.be('sid', 'fedrex');
select pg_temp.no('select pg_temp.cf()', 'for Admins');
rollback;
