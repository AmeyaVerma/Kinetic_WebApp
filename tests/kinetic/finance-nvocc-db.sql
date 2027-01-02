-- Finance pages with NVOCC bookings (3643, 3644), against the sums of money-db/seed.sql, on a LOCAL copy; rolled back.
\ir money-db/head.sql
create or replace function pg_temp.mon(c text) returns text language sql as $$ select concat_ws(' ', bookings, teu::int, revenue ->> 'inr', gp ->> 'inr') from fin_profit_by_month(c, '2031-03-01', '2031-03-31') $$;
select pg_temp.sw('nv_profit', true), pg_temp.sw('freight_profit', true), pg_temp.sw('finance_nvocc', false);
select pg_temp.shut();
\echo == off: freight only
select pg_temp.me('sid'); select pg_temp.is('the month', pg_temp.mon('kinetic'), '2 4 360000.00 175000.00');
\echo == on: together and apart
select pg_temp.sw('finance_nvocc', true); select pg_temp.me('sid');
select pg_temp.is('together', pg_temp.mon('kinetic'), '4 8 729400.00 331400.00'); select pg_temp.is('freight', pg_temp.mon('kinetic:freight'), '2 4 360000.00 175000.00'); select pg_temp.is('NVOCC', pg_temp.mon('kinetic:nvocc'), '2 4 369400.00 156400.00');
select pg_temp.is('NVOCC = Kinetic Home', (select gp ->> 'inr' from fin_profit_by_month('kinetic:nvocc', '2031-03-01', '2031-03-31')), (select amount::text from kl_home_money('2031-03-01') where line = 'Profit'));
select pg_temp.is('NVOCC = Company report', ((select sum((p ->> 'profit')::numeric) from jsonb_array_elements(md_company_report() -> 'profit') p where p ->> 'month' = '2031-03-01') + (select sum((p ->> 'inr')::numeric) from jsonb_array_elements(md_company_report() -> 'profit_month') p where p ->> 'month' = '2031-03-01'))::text, '156400.00');
select pg_temp.is('by customer', (select string_agg(customer || ' ' || bookings || ' ' || (gp ->> 'inr'), ', ' order by customer) from fin_customer_profit('kinetic', '2031-03-01', '2031-03-31')), 'Empty moves 0 -29000.00, Sample Imports 2 109800.00, Sample Traders 2 250600.00');
select pg_temp.is('by service', (select string_agg(key || ' ' || bookings || ' ' || (gp ->> 'inr'), ', ' order by key) from fin_sales('kinetic', '2031-03-01', '2031-03-31', 'service')), 'Import Sea FCL 2 175000.00, NVOCC Export 1 142600.00, NVOCC Import 1 42800.00, No booking 0 -29000.00');
select pg_temp.is('by agent, his open statement beside it', (select concat_ws(' ', bookings, gp ->> 'inr', soa_open ->> 'inr') from fin_agent_scorecard('kinetic', '2031-03-01', '2031-03-31') where agent = 'Test Sohar Agency'), '2 185400.00 74400.00');
select pg_temp.is('GP per TEU', (select string_agg(key || ' ' || (gp_per_teu ->> 'inr'), ', ' order by key) from fin_gp_per_teu('kinetic:nvocc', '2031-03-01', '2031-03-31', 'lane')), 'NHAVA SHEVA → SOHAR 71300.00, SOHAR → NHAVA SHEVA 21400.00');
select pg_temp.is('leakage says what is missing and not the empty moves', (select string_agg(ref || ': ' || kind, ', ') from fin_leakage('kinetic', '2031-03-01', '2031-03-31')), null);
select pg_temp.is('payables due that week', (select fin_owner_figures('kinetic', '2031-03-10') -> 'gp' -> 'now' ->> 'inr'), '331400.00');
select pg_temp.is('the bookings behind a figure', (select string_agg(ref || ' ' || mode, ', ' order by ref) from fin_booking_lite(array[pg_temp.g('x1'), pg_temp.g('m1'), '00000000-0000-4000-8000-0000000004b1'])), 'TM-F1 Sea FCL, TM-M1 NVOCC, TM-X1 NVOCC');
select pg_temp.is('the invoices of a booking', (select string_agg(erp_ref, ', ' order by erp_ref) from fin_ar_docs('booking', null, null, pg_temp.g('x1')) where ff_shipment_id = pg_temp.g('x1')), 'TM/F1, TM/L1');
select pg_temp.is('one booking', (select gp ->> 'inr' from fin_booking_profit(null, null, null, pg_temp.g('m1'))), '42800.00');

\echo == a new tax invoice raises the month by exactly its amount, and no freight figure moves
select pg_temp.pg(); set local session_replication_role = replica;
insert into invoices (id, tenant_id, invoice_no, erp_ref, series, fy_code, type, doc_kind, status, booking_id, party_name, invoice_date, currency, subtotal, tax_total, total_inr, grand_total, made_in_erp, locked_at, bill_type) values
  ('00000000-0000-4000-8000-0000000003c9', '346b813c-572d-487a-ba55-e800f04753fd', 'TM/L9', 'TM/L9', 'T', '3031', 'AR', 'Tax Invoice', 'Approved', pg_temp.g('x1'), 'Sample Traders', '2031-03-11', 'INR', 1234, 0, 1234, 1234, true, now(), 'local');
delete from kl_booking_slot_costs where booking_id = pg_temp.g('x1'); delete from booking_charges where id = '00000000-0000-4000-8000-0000000003d1';
set local session_replication_role = origin; select pg_temp.me('sid');
select pg_temp.is('sales of the month', (select sum((revenue ->> 'inr')::numeric)::text from fin_sales('kinetic', '2031-03-01', '2031-03-31', 'customer')), '730634.00'); select pg_temp.is('freight', pg_temp.mon('kinetic:freight'), '2 4 360000.00 175000.00');
select pg_temp.is('the booking says what is missing', (select gp ->> 'missing' from fin_booking_profit(null, null, null, pg_temp.g('x1'))), 'Buy');
select pg_temp.is('and the list of faults too', (select detail from fin_leakage('kinetic', '2031-03-01', '2031-03-31') where kind = 'Profit not complete'), 'Missing: Buy');
\echo == refused, and other companies
select pg_temp.t(w, 'profit of an NVOCC booking', format('select gp::text from fin_booking_profit(null, null, null, %L)', pg_temp.g('m1')), 'Profit is for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'bookings of Finance', 'select ref from _fin_bookings(array[auth_tenant_id()]) limit 1', 'permission denied') from unnest(array['sud', 'sid']) w;
select pg_temp.rks('sid'); select pg_temp.is('RKS sees no NVOCC', (select count(*)::text from fin_booking_profit('rks', null, null) where service ilike 'nvocc%'), '0');
\echo == proformas of the old ERP are not "billed on proforma"
select pg_temp.sw('finance_nvocc', true); select pg_temp.me('sid');
select pg_temp.is('old proformas are left out, ours are in', (select (count(*) filter (where d.invoice_no like 'KLPRO-OLD%'))::text || ' ' || (count(*) filter (where d.erp_ref = 'TM/L1'))::text from fin_ar_docs('proforma', '2026-04-01', '2031-12-31', null) d), '0 1');
select pg_temp.sw('finance_nvocc', false); select pg_temp.me('sid');
select pg_temp.is('off: as before', (select (count(*) > 0)::text from fin_ar_docs('proforma', '2026-04-01', '2031-12-31', null) d where d.invoice_no like 'KLPRO-OLD%'), 'true');
rollback;
