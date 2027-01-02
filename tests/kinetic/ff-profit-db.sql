-- Kinetic freight profit by the RKS rule (3642): by hand, on every screen the same, refused to staff, RKS untouched. A LOCAL copy; rolled back.
\ir money-db/head.sql
insert into pg_temp.t values ('f1', '00000000-0000-4000-8000-0000000004b1'), ('f2', '00000000-0000-4000-8000-0000000004b2');
set local session_replication_role = replica; update public.ff_shipments set booking_party_id = '00000000-0000-4000-8000-0000000009a1' where id in (pg_temp.g('f1'), pg_temp.g('f2')); set local session_replication_role = origin;
create or replace function pg_temp.ways(b text) returns text language sql as $$
  select concat_ws(' ', (select 'finance ' || (gp ->> 'inr') || coalesce(' missing ' || (gp ->> 'missing'), '') from fin_booking_profit(null, null, null, pg_temp.g(b))),
    (select 'reports ' || round(sell_inr - cost_zoho_inr) from profit_actual() where ff_shipment_id = pg_temp.g(b)), (select 'usd-inr ' || round(sell_inr_total - cost_inr_total) from profit_by_shipment() where ff_shipment_id = pg_temp.g(b)),
    (select 'company ' || (p ->> 'profit') || ' ' || (p ->> 'missing') from jsonb_array_elements(md_company_report() -> 'profit') p where p ->> 'ff' = pg_temp.g(b)::text)) $$;

\echo == off: as before
select pg_temp.sw('freight_profit', false), pg_temp.sw('nv_profit', false);
select pg_temp.me('sid'); select pg_temp.is('Finance counted invoices less matched bills', (select gp ->> 'inr' from fin_booking_profit(null, null, null, pg_temp.g('f1'))), '300000.00');
select pg_temp.t('sid', 'the RKS list', 'select ref from rks_booking_profit() limit 1', 'for Admins');

\echo == on
select pg_temp.sw('freight_profit', true); select pg_temp.me('sid');
select pg_temp.is('open: in no total', regexp_replace(pg_temp.ways('f1'), 'company [0-9.]+', 'company'), 'finance 0.00 missing Booking not closed company ["Booking not closed"]');
select pg_temp.shut(); select pg_temp.me('sid');
select pg_temp.is('Collect, four places', pg_temp.ways('f1'), 'finance 108000.00 reports 108000 usd-inr 108000 company 108000.00 []');
select pg_temp.is('Prepaid, four places', pg_temp.ways('f2'), 'finance 67000.00 reports 67000 usd-inr 67000 company 67000.00 []');
select pg_temp.is('customer page', (select profit_inr::text from rks_customer_profit('00000000-0000-4000-8000-0000000009a1')), '175000.00');
select pg_temp.is('the open part of the Company report says freight only', (md_company_report() -> 'profit_kinds')::text, '["ff"]');
select pg_temp.pg(); set local session_replication_role = replica; update sales_purchase_docs set removed_at = now() where id = '00000000-0000-4000-8000-0000000004f1'; set local session_replication_role = origin;
select pg_temp.me('sid'); select pg_temp.is('without the line''s freight invoice: the buy is the cost', pg_temp.ways('f1'), 'finance 108000.00 reports 108000 usd-inr 108000 company 108000.00 []');

\echo == staff never
select pg_temp.t(w, 'profit of a booking', format('select gp::text from fin_booking_profit(null, null, null, %L)', pg_temp.g('f2')), 'Profit is for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'the profit list', 'select ref from rks_booking_profit() limit 1', 'for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'the month''s profit', 'select 1::text from fin_profit_by_month(''kinetic'', null, null) limit 1', 'Profit is for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.me('sud'); select pg_temp.is('dollars and rupees: nothing', (select count(*)::text from profit_by_shipment()), '0'); select pg_temp.is('customer page: nothing', (select count(*)::text from rks_customer_profit('00000000-0000-4000-8000-0000000009a1')), '0');
select pg_temp.pg(); select pg_temp.is('Kinetic is not RKS', is_rks_tenant('346b813c-572d-487a-ba55-e800f04753fd')::text, 'false');
rollback;
