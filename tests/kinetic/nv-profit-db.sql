-- NVOCC profit by one rule (3640, 3641): against the sums worked out by hand in money-db/seed.sql, on a LOCAL copy; rolled back.
--   psql -h /var/run/postgresql -d <copy> -f tests/kinetic/nv-profit-db.sql
\ir money-db/head.sql
create or replace function pg_temp.pr(b text) returns text language sql security definer as $$ select profit::text || ' ' || missing::text from public._kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g(b)) $$;
create or replace function pg_temp.home() returns text language sql as $$ select string_agg(line || ' ' || round(amount), ', ' order by o) from (select *, row_number() over () o from public.kl_home_money('2031-03-01') where section = 'month') x $$;

\echo == switched off: the old Home, no profit, no company report part
select pg_temp.sw('nv_profit', false), pg_temp.sw('freight_profit', false);
select pg_temp.me('sid');
select pg_temp.is('old Home lines', (select count(*)::text from kl_home_money('2031-03-01') where line = 'Buy (slots, depot, haulage)'), '2');
select pg_temp.is('no booking profit', (select count(*)::text from kl_booking_profit(pg_temp.g('x1'))), '0');
select pg_temp.is('no profit in the Company report', (md_company_report() ->> 'profit'), null);

\echo == on: by hand
select pg_temp.sw('nv_profit', true);
select pg_temp.me('sid');
select pg_temp.is('open: no profit, and it says why', (select coalesce(profit::text, 'none') || ' ' || missing::text from kl_booking_profit(pg_temp.g('x1'))), 'none {"Booking not closed"}');
select pg_temp.shut(); select pg_temp.me('sid');
select pg_temp.is('export', (select income || ' ' || cost || ' ' || profit || ' ' || missing::text from kl_booking_profit(pg_temp.g('x1'))), '256400.00 113800.00 142600.00 {}');
select pg_temp.is('import', (select income || ' ' || cost || ' ' || profit || ' ' || missing::text from kl_booking_profit(pg_temp.g('m1'))), '113000.00 70200.00 42800.00 {}');
select pg_temp.is('Home: the month', pg_temp.home(), 'Sell 369400, Slot cost 128000, Terminal, haulage and depot 39000, Agents'' and ports'' share, commission 8000, Port charges (our containers) 3000, Repairs 6000, Empty moves 29000, Profit 156400, Containers in the profit 3');
select pg_temp.is('Company report: the same', (select sum((p ->> 'profit')::numeric)::text from jsonb_array_elements(md_company_report() -> 'profit') p where p ->> 'month' = '2031-03-01'), '185400.00');
select pg_temp.is('Company report: empty moves', (select string_agg((p ->> 'what') || ' ' || (p ->> 'inr'), ',') from jsonb_array_elements(md_company_report() -> 'profit_month') p where p ->> 'month' = '2031-03-01'), 'Empty moves -29000.00');

\echo == what is missing is named, and is in no total
select pg_temp.pg(); set local session_replication_role = replica;
delete from kl_booking_slot_costs where booking_id = pg_temp.g('x1'); delete from booking_charges where id = '00000000-0000-4000-8000-0000000003d1';
select pg_temp.is('slot cost taken out', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('x1'))), '{"Slot cost"}');
select pg_temp.me('sid'); select pg_temp.is('no profit is given', (select coalesce(profit::text, 'none') from kl_booking_profit(pg_temp.g('x1'))), 'none');
select pg_temp.is('Home leaves it out and says so', (select string_agg(line || ' ' || round(amount) || ' ' || coalesce(note, ''), ', ') from kl_home_money('2031-03-01') where line in ('Profit', 'Not complete, not in the profit')), 'Profit 13800 1 of 2 bookings are closed with their rates in, Not complete, not in the profit 256400 1 booking');
select pg_temp.pg(); insert into booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values ('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('x1'), 'Slot cost', 'buy', 1000, 'USD');
select pg_temp.is('slot cost typed as a buy line', pg_temp.pr('x1'), '142600.00 {}');

\echo == every cost once
update kl_port_invoices set doc_id = null where id = '00000000-0000-4000-8000-000000000391';
update sales_purchase_docs set booking_id = pg_temp.g('x1') where id = '00000000-0000-4000-8000-0000000003f3';
select pg_temp.is('the port paper uploaded on the booking too, not tied: it counts', pg_temp.pr('x1'), '139600.00 {}');
update kl_port_invoices set doc_id = '00000000-0000-4000-8000-0000000003f3' where id = '00000000-0000-4000-8000-000000000391';
select pg_temp.is('tied to the port invoice: once', pg_temp.pr('x1'), '142600.00 {}');
update kl_port_invoices set removed_at = now() where id = '00000000-0000-4000-8000-000000000391';
select pg_temp.is('port invoice removed', pg_temp.pr('x1'), '145600.00 {}'); update kl_port_invoices set removed_at = null where id = '00000000-0000-4000-8000-000000000391';
insert into booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values ('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('x1'), 'Terminal handling', 'buy', 99999, 'INR');
select pg_temp.is('a typed terminal cost beside the terminal''s invoice', pg_temp.pr('x1'), '142600.00 {}');
update sales_purchase_docs set inv_total = null where id = '00000000-0000-4000-8000-0000000003f1';
select pg_temp.is('an invoice whose amount is not read', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('x1'))), '{"Amount of 1 vendor invoice"}');
update sales_purchase_docs set inv_total = 23600 where id = '00000000-0000-4000-8000-0000000003f1';

\echo == the agent and the terms
update kl_settlement_lines set removed = true where id = '00000000-0000-4000-8000-000000000384';
select pg_temp.is('freight the agent collected is not on the statement', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('m1'))), '{"Freight the agent collected"}');
update kl_settlement_lines set removed = true where booking_id = pg_temp.g('m1');
select pg_temp.is('no statement at all', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('m1'))), '{"Agent SOA"}');
update kl_settlement_lines set removed = false where booking_id = pg_temp.g('m1');
update bookings set freight_terms = null where id = pg_temp.g('m1');
select pg_temp.is('no Prepaid or Collect', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('m1'))), '{"Freight terms"}'); update bookings set freight_terms = 'Prepaid' where id = pg_temp.g('m1');
delete from booking_charges where id = '00000000-0000-4000-8000-0000000003d2';
select pg_temp.is('an ICD asks for the haulage', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('m1'))), '{Haulage}');
update invoices set status = 'Cancelled' where id = '00000000-0000-4000-8000-0000000003c1';
select pg_temp.is('a cancelled freight invoice', (select missing::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g('x1'))), '{"Freight invoice"}');
select pg_temp.is('old imported invoices are sales and are not asked for again', (select (sum(income) > 0 and bool_and(not missing && array['Freight invoice', 'Local invoice']))::text from _kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd') p where p.booking_id in (select booking_id from invoices where not made_in_erp and doc_kind = 'Tax Invoice')), 'true');
set local session_replication_role = origin;

delete from booking_milestones where booking_id = pg_temp.g('m1') and key = 'lc_close';
\echo == funds of the Company report: the import has its slot invoice in, so only the typed terminal charge is still to come (its haulage was taken off above)
select pg_temp.is('funds of the import', (select concat_ws(' ', slot, other, coming, missing) from _kl_nv_funds('346b813c-572d-487a-ba55-e800f04753fd') where booking_id = pg_temp.g('m1')), '0.00 7000.00 0.00 {}');

\echo == refused
select pg_temp.t(w, 'profit of a booking', format('select income::text from kl_booking_profit(%L)', pg_temp.g('x1')), 'for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'the month', 'select line from kl_home_money(''2031-03-01'') limit 1', 'Not allowed') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'the inner function', 'select income::text from _kl_nv_profit(auth_tenant_id()) limit 1', 'permission denied') from unnest(array['sud', 'sid']) w;
select pg_temp.t(w, 'the money lines', 'select inr::text from _kl_nv_money(auth_tenant_id()) limit 1', 'permission denied') from unnest(array['sud', 'sid']) w;
select pg_temp.rks('sid'); select pg_temp.is('RKS: nothing of Kinetic', (select count(*)::text from kl_booking_profit(pg_temp.g('x1'))), '0');
select pg_temp.pg(); select pg_temp.is('Kinetic is not RKS', is_rks_tenant('346b813c-572d-487a-ba55-e800f04753fd')::text, 'false');
rollback;
