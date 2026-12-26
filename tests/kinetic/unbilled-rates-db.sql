-- One list of unbilled bookings (3647) and the rates reminder (3648) at Kinetic, on a LOCAL copy; rolled back.
\ir money-db/head.sql
create or replace function pg_temp.ub(k text) returns text language sql as $$ select string_agg(concat_ws(' ', ref, kind, missing_part, sailed, proforma), ', ' order by ref) from rks_unbilled() where ref like 'TM-%' and (k is null or kind = k) $$;
create or replace function pg_temp.rm() returns text language sql as $$ select string_agg(concat_ws(' ', ref, kind, array_to_string(missing, '+')), ', ' order by ref) from rks_rates_missing() where ref like 'TM-%' $$;
select pg_temp.sw('nv_profit', true), pg_temp.sw('freight_profit', true), pg_temp.sw('finance_nvocc', true), pg_temp.sw('unbilled_one_list', false), pg_temp.sw('rates_missing', false);
\echo == off
select pg_temp.me('sid'); select pg_temp.is('no list', (select count(*)::text from rks_unbilled()), '0'); select pg_temp.t('sid', 'the reminder', 'select ref from rks_rates_missing() limit 1', 'Buy and sell are for Admins');
\echo == on: not sailed, not arrived
select pg_temp.sw('unbilled_one_list', true), pg_temp.sw('rates_missing', true); select pg_temp.me('sid');
select pg_temp.is('a planned date is not a sailing', pg_temp.ub('nvocc'), null);
select pg_temp.pg(); set local session_replication_role = replica;
update bookings set shipped_on_board = '2026-12-01' where booking_ref = 'TM-X1'; update bookings set arrival_date = '2026-12-05' where booking_ref = 'TM-M1'; set local session_replication_role = origin;
select pg_temp.me('sid');
select pg_temp.is('sailed export: its freight invoice is made, the local one is on proforma only', pg_temp.ub('nvocc'), 'TM-X1 nvocc local 2026-12-01 t');
\echo == the agent collects the import freight, so only its local invoice counts
select pg_temp.pg(); set local session_replication_role = replica; update invoices set deleted_at = now() where erp_ref in ('TM/L2', 'TM/F1', 'TM/L1', 'TM/D1'); set local session_replication_role = origin; select pg_temp.me('sid');
select pg_temp.is('import Prepaid asks the local invoice only', pg_temp.ub('nvocc'), 'TM-M1 nvocc local 2026-12-05 f, TM-X1 nvocc both 2026-12-01 f');
select pg_temp.is('Finance has the same bookings, whatever the period', (select string_agg(ref, ',' order by ref) from fin_unbilled_jobs('kinetic', '2026-04-01', '2026-04-02', current_date)), (select string_agg(ref, ',' order by ref) from rks_unbilled()));
select pg_temp.pg(); set local session_replication_role = replica;
insert into invoices (id, tenant_id, invoice_no, series, type, doc_kind, status, booking_id, party_name, invoice_date, currency, total_inr, grand_total, made_in_erp) values ('00000000-0000-4000-8000-0000000003c8', '346b813c-572d-487a-ba55-e800f04753fd', 'OLD/1', 'S', 'AR', 'Tax Invoice', 'Draft', pg_temp.g('x1'), 'Sample Traders', '2026-11-11', 'INR', 1, 1, false);
set local session_replication_role = origin; select pg_temp.me('sid');
select pg_temp.is('an old invoice counts as billed', pg_temp.ub('nvocc'), 'TM-M1 nvocc local 2026-12-05 f');
select pg_temp.is('no real booking with an old invoice is in it', (select count(*)::text from rks_unbilled() u join invoices i on i.booking_id = u.booking_id and not i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')), '0');
\echo == rates
select pg_temp.is('only the import has no sell rate', pg_temp.rm(), 'TM-M1 nvocc Sell');
select pg_temp.pg(); set local session_replication_role = replica; delete from kl_booking_slot_costs where booking_id = pg_temp.g('x1'); delete from booking_charges where id in ('00000000-0000-4000-8000-0000000003d1', '00000000-0000-4000-8000-0000000003d4'); update bookings set freight_terms = null where booking_ref = 'TM-M1'; delete from ff_agent_rates where ff_shipment_id = '00000000-0000-4000-8000-0000000004b2'; set local session_replication_role = origin; select pg_temp.me('sid');
select pg_temp.is('what is missing', pg_temp.rm(), 'TM-F2 freight Buy+Sell, TM-M1 nvocc Sell+Prepaid or Collect, TM-X1 nvocc Slot cost+Sell');
select pg_temp.t(w, 'the reminder', 'select ref from rks_rates_missing() limit 1', 'Buy and sell are for Admins') from unnest(array['sud', 'chi', 'dha']) w;
select pg_temp.me('sud'); select pg_temp.is('staff who see invoices get the list', (select (count(*) > 0)::text from rks_unbilled()), 'true');
select pg_temp.rks('sid'); select pg_temp.is('RKS: freight, no part', (select string_agg(distinct concat_ws(' ', kind, coalesce(missing_part, '-')), ',') from rks_unbilled()), 'freight -');
select pg_temp.is('RKS rates', (select string_agg(distinct kind, ',') from rks_rates_missing()), 'freight');
rollback;
