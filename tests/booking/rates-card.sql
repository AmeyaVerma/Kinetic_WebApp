-- SQL 4082 (kr/157): buy once then locked, payable to line worked out, the line's bill against it, ancillary profit, Incentive paid after closing. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627009931' \gset
select pg_temp.keep('nv', b.id) from public.bookings b where b.booking_ref = 'KLNVO2627000062' \gset
set local session_replication_role = replica;
delete from public.ff_containers where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff');
delete from public.incentive_payments where ff_shipment_id = pg_temp.id('ff'); delete from public.booking_rate_parts where ff_shipment_id = pg_temp.id('ff') or booking_id = pg_temp.id('nv'); delete from public.sales_purchase_docs where ff_shipment_id = pg_temp.id('ff');
set local session_replication_role = origin;
update public.ff_shipments set number_of_containers = '17', size_of_container = '20GP', container_type = null, closed_at = null where id = pg_temp.id('ff');
create or replace function pg_temp.save(buy numeric, reb numeric, inc numeric default 100, typ text default '20GP', cur text default 'USD') returns void language sql as $$
  select public.save_agent_rates(pg_temp.id('ff'), jsonb_build_array(jsonb_build_object('container_type', typ, 'currency', cur, 'sell_rate', 1365, 'buy_rate', buy, 'rebate_rate', reb, 'incentive_rate', inc, 'line_paid_rate', 9999)), (select max(updated_at)::text from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff'))) $$;
create or replace function pg_temp.rate(c text) returns text language sql security definer as $$ select to_jsonb(r) ->> c from public.ff_agent_rates r where ff_shipment_id = pg_temp.id('ff') $$;
select pg_temp.be('seema', 'rks');
select pg_temp.save(0, 25);
select pg_temp.eq('no buy yet: no payable', pg_temp.rate('line_paid_rate'), null);
select pg_temp.save(1079, 25);
select pg_temp.eq('payable to line = buy + rebate, whatever the screen sends', pg_temp.rate('line_paid_rate'), '1104');
select pg_temp.eq('who entered the buy', pg_temp.rate('buy_by'), '75e73303-a118-4169-a636-e74549d5e03e');
select pg_temp.no($$select pg_temp.save(1080, 25)$$, 'cannot be changed by anyone');
select pg_temp.no($$select pg_temp.save(0, 25)$$, 'cannot be changed by anyone');
select pg_temp.no($$select pg_temp.save(1079, 25, 100, '20GP', 'INR')$$, 'cannot be changed by anyone');
select pg_temp.no($$select pg_temp.save(1079, 25, 100, '40HC')$$, 'cannot be taken off');
select pg_temp.be('sid', 'rks');
select pg_temp.no($$select pg_temp.save(1000, 25)$$, 'cannot be changed by anyone');
select pg_temp.save(1079, 61);
select pg_temp.eq('the rebate can be raised', pg_temp.rate('line_paid_rate'), '1140');
select pg_temp.save(1079, 25);
select pg_temp.back();
select pg_temp.no($$update public.ff_agent_rates set buy_rate = 1 where ff_shipment_id = pg_temp.id('ff')$$, 'cannot be changed by anyone');
-- the line's invoices: two of them, one uploaded twice; storage is not freight
insert into public.sales_purchase_docs (tenant_id, ff_shipment_id, path, file_name, vendor, vendor_invoice_no, uploaded_by, uploaded_by_name, kind, inv_read)
select pg_temp.co('rks'), pg_temp.id('ff'), 'TEST/' || n, n, 'TEST LINE', no, (select id from people_ where who = 'sud'), 'TEST', k, c::jsonb from (values
  ('a.pdf', 'TEST-1', 'freight', '{"charges":[{"name":"SEA FREIGHT","cur":"USD","rate":1079,"qty":17},{"name":"THC","cur":"INR","rate":5000,"qty":17}]}'),
  ('b.pdf', 'TEST 2', 'local', '{"charges":[{"name":"REPOSITIONING","cur":"USD","rate":25,"qty":17},{"name":"Storage charge","cur":"USD","rate":91,"qty":3}]}')) v(n, no, k, c);
select pg_temp.be('sid', 'rks');
select pg_temp.eq('billed = buy + rebate: nothing to tell', (select count(*) from public.line_over_payable(pg_temp.id('ff'))), 0::bigint);
select pg_temp.back();
update public.sales_purchase_docs set inv_read = jsonb_set(inv_read, '{charges,0,rate}', '61') where file_name = 'b.pdf' and ff_shipment_id = pg_temp.id('ff');
select pg_temp.be('sid', 'rks');
select pg_temp.eq('billed more: USD 36 on 17', (select o.n || ' ' || o.billed || ' ' || o.payable || ' ' || o.excess from public.line_over_payable(pg_temp.id('ff')) o), '17 19380.00 18768.00 612.00');
select pg_temp.back();
select pg_temp.eq('the same words beside the invoice', (select public._purchase_buy_note(id) from public.sales_purchase_docs where file_name = 'a.pdf' and ff_shipment_id = pg_temp.id('ff')), 'The line billed USD 1,140 per container. That is USD 36 more than buy + rebate (1,104), USD 612 on 17 containers.');
-- ancillary profit and the Incentive paid mark
select pg_temp.be('sud', 'rks');
select pg_temp.no($$select * from public.line_over_payable()$$, 'for Admins');
select pg_temp.no($$select public.booking_rate_parts_save(pg_temp.id('ff'), null, '{"ancillary":500}')$$, 'Only an Admin');
select pg_temp.no($$select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date - 1, 'Credit note')$$, 'Only an Admin');
select pg_temp.be('sid', 'rks');
select public.booking_rate_parts_save(pg_temp.id('ff'), null, '{"ancillary":500}');
select pg_temp.no($$select public.booking_rate_parts_save(pg_temp.id('ff'), null, '{"rebate":5}')$$, 'stand with its rates');
select pg_temp.no($$select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date - 1, 'Credit note')$$, 'only after the booking is closed');
select pg_temp.back(); update public.ff_shipments set closed_at = now() where id = pg_temp.id('ff'); select pg_temp.be('capt', 'rks');
select pg_temp.no($$select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date + 2, 'Credit note')$$, 'not a day to come');
select pg_temp.no($$select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date - 1, 'Cash')$$, 'credit note or commission');
select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date - 1, 'Credit note');
select pg_temp.eq('the mark keeps the amount', (select currency || ' ' || amount from public.incentive_payments where ff_shipment_id = pg_temp.id('ff') and undone_at is null), 'USD 1700');
select pg_temp.no($$select public.incentive_mark_paid(pg_temp.id('ff'), null, current_date - 1, 'Credit note')$$, 'already marked');
select pg_temp.no($$select pg_temp.save(1079, 25, 50)$$, 'marked as paid');
select public.incentive_mark_undo((select id from public.incentive_payments where ff_shipment_id = pg_temp.id('ff') and undone_at is null));
select pg_temp.be('sud', 'rks');
select pg_temp.eq('staff read no ancillary profit and no mark', (select count(*) from public.booking_rate_parts) + (select count(*) from public.incentive_payments) + (select count(*) from public.ff_agent_rates), 0::bigint);
-- Kinetic NVOCC: the slot cost is the buy
select pg_temp.back(); delete from public.kl_booking_slot_costs where booking_id = pg_temp.id('nv');
create or replace function pg_temp.slot(rate numeric, n int default 3, typ text default '20GP') returns void language sql as $$ select public.kl_set_booking_slot_costs(pg_temp.id('nv'), jsonb_build_array(jsonb_build_object('box_type', typ, 'boxes', n, 'rate', rate, 'currency', 'USD', 'slot_partner', 'TEST CARRIER'))) $$;
select pg_temp.be('seema');
select pg_temp.slot(400); select pg_temp.slot(400, 2);
select pg_temp.no($$select pg_temp.slot(410)$$, 'cannot be changed by anyone');
select pg_temp.no($$select public.kl_set_booking_slot_costs(pg_temp.id('nv'), '[]')$$, 'cannot be changed by anyone');
select pg_temp.no($$update public.booking_charges set amount = 5 where booking_id = pg_temp.id('nv') and type = 'buy' and charge_name like 'Slot cost%'$$, 'cannot be changed by anyone');
select pg_temp.no($$delete from public.booking_charges where booking_id = pg_temp.id('nv') and type = 'buy' and charge_name like 'Slot cost%'$$, '');
select public.booking_rate_parts_save(null, pg_temp.id('nv'), '{"incentive":50,"rebate":20,"ancillary":100}');
select pg_temp.eq('NVOCC incentive, all containers', (select incentive_rate || ' ' || rebate_rate || ' ' || ancillary from public.booking_rate_parts where booking_id = pg_temp.id('nv')), '50 20 100');
select pg_temp.no($$select public.incentive_mark_paid(null, pg_temp.id('nv'), current_date - 1, 'Commission expense')$$, 'only after the booking is closed');
select pg_temp.be('sid', 'rks');
select pg_temp.eq('RKS reads nothing of Kinetic', (select count(*) from public.booking_rate_parts where booking_id is not null), 0::bigint);
rollback;
