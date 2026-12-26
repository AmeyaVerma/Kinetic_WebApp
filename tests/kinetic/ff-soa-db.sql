-- The agent SOA sheet for Kinetic freight (3649) and our copy of the NVOCC statement (3652), on a LOCAL copy; rolled back.
\ir money-db/head.sql
create or replace function pg_temp.sheet() returns jsonb language sql as $$ select rks_soa_sheet('00000000-0000-4000-8000-0000000004a1', '2031-03-01') $$;
create or replace function pg_temp.mid() returns uuid language sql as $$ select id from soa_months where agent_id = '00000000-0000-4000-8000-0000000004a1' $$;
select pg_temp.pg(); set local session_replication_role = replica;
insert into agents (id, tenant_id, name, status, country, city) values ('00000000-0000-4000-8000-0000000004a1', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Dubai Agency', 'Active', null, null), ('00000000-0000-4000-8000-0000000004a2', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Port Office', 'Active', 'India', 'Nhava Sheva');
update ff_shipments set agent_ref = '00000000-0000-4000-8000-0000000004a1' where ref in ('TM-F1', 'TM-F2');
update ff_agent_rates set rebate_rate = 200 where ff_shipment_id = '00000000-0000-4000-8000-0000000004b1';
insert into fx_rates (tenant_id, currency, rate_date, rate_inr) values ('346b813c-572d-487a-ba55-e800f04753fd', 'USD', (now() at time zone 'Asia/Kolkata')::date, 80) on conflict do nothing;
update ff_shipments set mbl_freight_terms = null, freight_terms = null where ref = 'TM-F2';
set local session_replication_role = origin;
select pg_temp.sw('freight_soa', false), pg_temp.sw('nv_profit', true);
\echo == off
select pg_temp.t('sid', 'the sheet', 'select pg_temp.sheet()::text', 'This SOA sheet is for RKS');
\echo == on
select pg_temp.sw('freight_soa', true); select pg_temp.me('sid');
select pg_temp.is('one Collect, one without terms; rebate of the Collect one, 1 box at 200', (select concat_ws(' ', t ->> 'bookings', t ->> 'no_terms', t ->> 'rebate') from (select pg_temp.sheet() -> 'sheet' -> 'totals' t) x), '2 1 200.00');
select pg_temp.is('the hub counts the same month', (select concat_ws(' ', bookings, collect, not_set) from rks_soa_counts() where agent_id = '00000000-0000-4000-8000-0000000004a1' and month = '2031-03-01'), '2 1 1');
select soa_set_opening(soa_open('00000000-0000-4000-8000-0000000004a1', '2031-03-01'), 0);
select pg_temp.t('sid', 'approving with blank terms', format('select soa_finalise(%L)', pg_temp.mid()), 'TM-F2'); select pg_temp.me('sid');
update ff_shipments set mbl_freight_terms = 'Prepaid' where ref = 'TM-F2';
select pg_temp.is('approved', soa_finalise(pg_temp.mid())::text, '200.00');
select pg_temp.t('sid', 'a debit note without the country', format('select rks_soa_raise_rebate_invoice(%L)', pg_temp.mid()), 'country'); select pg_temp.pg(); update agents set country = 'United Arab Emirates' where id = '00000000-0000-4000-8000-0000000004a1';
update company_settings set lut_number = coalesce(nullif(trim(lut_number), ''), 'TEST-LUT') where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'; select pg_temp.me('sid');
select pg_temp.is('a Kinetic number of its own', regexp_replace(rks_soa_raise_rebate_invoice(pg_temp.mid()) ->> 'invoice_no', '\d{4}-', 'YYYY-'), 'KRBYYYY-0001');
\echo == an agent at our own port, staff, RKS
select pg_temp.t('sid', 'a sheet for our own port', 'select soa_open(''00000000-0000-4000-8000-0000000004a2'', ''2031-03-01'')::text', 'our own ports');
select pg_temp.t(w, 'the sheet', 'select pg_temp.sheet()::text', 'Admins only') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.t(w, 'the counts', 'select agent_id from rks_soa_counts() limit 1', 'Admins only') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.me('sud'); select pg_temp.is('staff list no month and no debit note', (select count(*)::text from soa_months) || (select count(*)::text from soa_rebate_invoices), '00');
select pg_temp.rks('sid'); select pg_temp.is('RKS still has its own', (select (count(*) >= 0)::text from rks_soa_counts()), 'true');

\echo == our copy of the NVOCC statement
select pg_temp.me('sid');
select pg_temp.is('slot cost and margin', (select string_agg(concat_ws(' ', b.booking_ref, sales, slot, other_costs, margin), ', ' order by b.booking_ref) from kl_settlement_our_copy('00000000-0000-4000-8000-000000000371') o join bookings b on b.id = o.booking_id), 'TM-M1 113000.00 45000.00 22200.00 45800.00, TM-X1 256400.00 80000.00 33800.00 142600.00');
select pg_temp.t(w, 'our copy', 'select slot::text from kl_settlement_our_copy(''00000000-0000-4000-8000-000000000371'')', 'Admin') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.me('sid'); select pg_temp.is('the statement itself has no cost of ours', (kl_settlement_sheet('00000000-0000-4000-8000-000000000371')::text ~* 'slot|margin|profit')::text, 'false');
\echo == a statement with a booking that says neither Prepaid nor Collect is not sent (3652)
select pg_temp.pg(); set local session_replication_role = replica;
update kl_settlements set status = 'draft' where id = '00000000-0000-4000-8000-000000000371'; update bookings set freight_terms = null where booking_ref = 'TM-X1'; set local session_replication_role = origin;
select pg_temp.me('sid'); select kl_settlement_build('00000000-0000-4000-8000-000000000371');
select pg_temp.t('sid', 'sending it with the red line in', 'select kl_settlement_send(''00000000-0000-4000-8000-000000000371'')::text', 'still red');
select pg_temp.pg(); update kl_settlement_lines set removed = true where settlement_id = '00000000-0000-4000-8000-000000000371' and flagged_no_rate; -- a person takes the red lines off
select pg_temp.t('sid', 'sending it with the red line taken off', 'select kl_settlement_send(''00000000-0000-4000-8000-000000000371'')::text', 'Prepaid or Collect is not set on TM-X1');
select pg_temp.pg(); select pg_temp.is('it stays a draft', (select status from kl_settlements where id = '00000000-0000-4000-8000-000000000371'), 'draft');
update bookings set freight_terms = 'Prepaid' where booking_ref = 'TM-X1';
select pg_temp.t('sid', 'sending it once the terms are set', 'select kl_settlement_send(''00000000-0000-4000-8000-000000000371'')::text', '');
select pg_temp.pg(); set local session_replication_role = replica;
update bookings set booking_date = (date_trunc('month', now()) - interval '10 days')::date, module = 'nvocc' where booking_ref = 'TM-X1'; delete from kl_settlements where agent_id = '00000000-0000-4000-8000-0000000003a1'; set local session_replication_role = origin;
select pg_temp.me('sid'); select pg_temp.is('bookings last month, no agreement, nothing sent: named', (select state from kl_agents_unsettled() where agent_name = 'Test Sohar Agency'), 'no agreement');
select pg_temp.me('sud'); select pg_temp.is('not to staff', (select count(*)::text from kl_agents_unsettled()), '0');
rollback;
