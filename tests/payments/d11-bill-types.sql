-- D11 (3673): Detention and Repair recovery on NVOCC, and two freight invoices only to two different customers.
begin;
-- SQL 4052 (ocean freight = the booking's sell) has its own test, payments/freight-from-sell-db.sql; off in here, where the rates are made up
do $s$ begin if to_regprocedure('public._freight_sell_on(uuid)') is not null then execute 'create or replace function public._freight_sell_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to ''public'' as ''select false'''; end if; end $s$;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cross_trade, false) and not coalesce(cancelled, false) and not coalesce(voided, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments f where tenant_id = pg_temp.co('kinetic') and deleted_at is null and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by created_at desc limit 1;
insert into k_ select 'p' || row_number() over (order by created_at), id, null from public.parties where tenant_id = pg_temp.co('kinetic') and coalesce(gstin, '') <> '' and coalesce(state, '') <> '' order by created_at limit 2;
create or replace function pg_temp.mk(n text, bk text, ff text, p text, t text, line text) returns uuid language plpgsql as $$ declare r jsonb; begin
  r := to_jsonb(public.save_invoice(jsonb_strip_nulls(jsonb_build_object('doc_type', 'sales', 'booking_id', pg_temp.id(bk), 'ff_shipment_id', pg_temp.id(ff), 'party_id', pg_temp.id(p), 'invoice_date', current_date, 'currency', 'INR', 'exchange_rate', 1, 'bill_type', t,
    'lines', jsonb_build_array(jsonb_build_object('particulars', line, 'sac_code', '996521', 'qty', 1, 'rate', 1000, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 18, 'item_id', (select i.id from public.invoice_items i where i.tenant_id = public.auth_tenant_id() limit 1)))))));
  return pg_temp.keep(n, coalesce(r ->> 'id', r #>> '{}')::uuid); end $$;
create or replace function pg_temp.kind(n text) returns text language sql security definer as $$ select i.bill_type || ' ' || array_to_string(public._kl_invoice_kinds(i.id), ',') from public.invoices i where i.id = pg_temp.id(n) $$;
create or replace function pg_temp.made(k text) returns boolean language sql security definer as $$ select ok from public._kl_release_rows(pg_temp.id('b')) where key = k $$;
select pg_temp.be('sid');
select pg_temp.mk('D', 'b', null, 'p1', 'detention', 'Detention TEMU1234567 and documentation'), pg_temp.mk('R', 'b', null, 'p1', 'repair', 'M&R MR-0001 floor');
select pg_temp.eq('Detention', pg_temp.kind('D'), 'detention detention'); select pg_temp.eq('Repair recovery', pg_temp.kind('R'), 'repair repair');
select pg_temp.eq('the local invoice is still missing', pg_temp.made('local'), false);
select pg_temp.eq('named on the Lifecycle', (select string_agg(x ->> 'title', ', ' order by x ->> 'title') from jsonb_array_elements(public.kl_invoice_steps_list(pg_temp.id('b')) -> 'rows') x), 'Detention invoice, Repair recovery invoice');
-- two freight invoices
select pg_temp.mk('F1', 'b', null, 'p1', 'freight', 'OCEAN FREIGHT');
select pg_temp.no('select pg_temp.mk(''F2'', ''b'', null, ''p1'', ''freight'', ''OCEAN FREIGHT'')', 'already has a freight invoice to this customer');
select pg_temp.mk('F3', 'b', null, 'p2', 'freight', 'OCEAN FREIGHT'); select pg_temp.eq('one to another customer', pg_temp.kind('F3'), 'freight freight');
-- Kinetic freight keeps one, and has no such types
select pg_temp.mk('G1', null, 'f', 'p1', 'freight', 'OCEAN FREIGHT'); select pg_temp.no('select pg_temp.mk(''G2'', null, ''f'', ''p2'', ''freight'', ''OCEAN FREIGHT'')', 'Only one is allowed');
select pg_temp.mk('G3', null, 'f', 'p1', 'detention', 'Detention'); select pg_temp.yes('no Detention type there', (select bill_type is null from public.invoices where id = pg_temp.id('G3')));
select pg_temp.back(); select pg_temp.switch('nv_bill_types', false); select pg_temp.be('sid');
select pg_temp.no('select pg_temp.mk(''F4'', ''b'', null, ''p2'', ''freight'', ''OCEAN FREIGHT'')', 'Only one is allowed');
rollback;
