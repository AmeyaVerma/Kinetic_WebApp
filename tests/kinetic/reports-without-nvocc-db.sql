-- SQL 4080: people who may not see NVOCC amounts get the reports and what customers owe without NVOCC. As real people on a local copy; everything is rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/reports-without-nvocc-db.sql
begin;
\ir ../payments/people.sql
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty) values
  ('00000000-0000-4000-8000-00000000d0b2', pg_temp.co('kinetic'), 'TEST-RW-1', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', '2026-10-05', 'Prepaid', '20GP', 1);
select pg_temp.keep('nv', pg_temp.inv('nv', 'kinetic', '00000000-0000-4000-8000-00000000d0b2', null, 50000, p_kind => 'Tax Invoice'));
insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, tds_amount, currency, mode, reference, proof_path, created_by_name) values (pg_temp.co('kinetic'), pg_temp.id('nv'), current_date, 1000, 50, 'INR', 'Bank transfer', 'TEST-UTR-1', pg_temp.file(pg_temp.co('kinetic') || '/receipts/test-rw.pdf'), 'TEST');
create temp table got (who text, what text, n bigint); grant all on got to public;
create function pg_temp.look(w text) returns void language plpgsql as $$ begin
  insert into got select w, 'report', count(*) filter (where invoice_id = pg_temp.id('nv')) from public.rks_invoice_report(false);
  insert into got select w, 'received', count(*) filter (where invoice_id = pg_temp.id('nv')) from public.rks_receipts_report(false);
  insert into got select w, 'gaps', count(*) filter (where invoice_id = pg_temp.id('nv')) from public.rks_pay_gaps(false);
  insert into got select w, 'freight', count(*) filter (where ff_shipment_id is not null) from public.rks_invoice_report(false);
  insert into got select w, 'owe', count(*) filter (where x ->> 'id' = pg_temp.id('nv')::text) from jsonb_array_elements(public.rks_customers_owe(true) -> 'rows') x;
  insert into got select w, 'nvocc n', (public.rks_customers_owe() -> 'nvocc' ->> 'n')::bigint; end $$;
create function pg_temp.g(w text, x text) returns bigint language sql as $$ select n from got where who = w and what = x $$;
select pg_temp.be('sud'); select pg_temp.look('sud'); select pg_temp.be('sid'); select pg_temp.look('sid'); select pg_temp.be('chi'); select pg_temp.look('chi'); select pg_temp.back();
select pg_temp.eq(w || ' sees it in the report', pg_temp.g(w, 'report'), 1::bigint), pg_temp.eq(w || ' sees the payment', pg_temp.g(w, 'received'), 1::bigint), pg_temp.eq(w || ' sees what is pending', pg_temp.g(w, 'gaps'), 1::bigint),
  pg_temp.eq(w || ' has it in what customers owe', pg_temp.g(w, 'owe'), 1::bigint), pg_temp.yes(w || ' has an NVOCC part', pg_temp.g(w, 'nvocc n') > 0) from unnest(array['sud', 'sid']) w;
select pg_temp.eq('without the amounts: ' || x, pg_temp.g('chi', x), 0::bigint) from unnest(array['report', 'received', 'gaps', 'owe', 'nvocc n']) x;
select pg_temp.eq('the freight invoices are all there', pg_temp.g('chi', 'freight'), pg_temp.g('sid', 'freight'));
-- RKS is not touched
select pg_temp.be('sid', 'rks'); select pg_temp.keep('all', null, count(*)::text) from public.rks_invoice_report(false);
select pg_temp.be('chi', 'rks'); select pg_temp.eq('RKS: the same list for both', count(*)::text, (select v from k_ where name = 'all')) from public.rks_invoice_report(false);
select pg_temp.back();
rollback;
