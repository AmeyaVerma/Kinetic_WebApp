-- D7 (3668, 3669): who, when, before and after on the money and container records of RKS and Kinetic. Admins only. Reading jobs and Fedrex write nothing new.
begin;
\ir people.sql
insert into k_ select 'rf', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null order by created_at desc limit 1;
insert into k_ select 'b', id, booking_ref from public.bookings where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) order by created_at desc limit 1;
create or replace function pg_temp.lines(t text) returns bigint language sql security definer as $$ select count(*) from public.audit_log where table_name = t and changed_at >= now() $$;
create or replace function pg_temp.hist(t text, r uuid) returns bigint language sql as $$ select count(*) from public.record_history(t, r) where changed_at >= now() $$;
set local session_replication_role = replica; insert into public.ff_shipments (id, tenant_id, ref, mode, booking_type) values (gen_random_uuid(), pg_temp.co('fedrex'), 'SAMPLE-F1', 'Sea FCL', 'Import'); set local session_replication_role = origin; insert into k_ select 'ff', id, ref from public.ff_shipments where ref = 'SAMPLE-F1';
insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, tds_amount) values (pg_temp.co('rks'), pg_temp.id('rf'), 'SAMPLE HAULIERS', 'SH-1', current_date, 5000, 'INR', 1, 5000, 'Approved', true, 0), (pg_temp.co('fedrex'), pg_temp.id('ff'), 'SAMPLE HAULIERS', 'SH-F', current_date, 5000, 'INR', 1, 5000, 'Approved', true, 0);
select pg_temp.keep('v', id) from public.vendor_bills where bill_no = 'SH-1'; select pg_temp.keep('vf', id) from public.vendor_bills where bill_no = 'SH-F';
select pg_temp.eq('Fedrex writes none', (select count(*) from public.audit_log where record_id = pg_temp.id('vf')), 0::bigint);
select pg_temp.be('sid', 'rks');
select public.record_purchase_payment(pg_temp.id('v'), 1000, 'UTR83000001', current_date);
select pg_temp.eq('the payment, once', pg_temp.lines('purchase_payments'), 1::bigint);
select pg_temp.eq('the bill before and after', (select (old_data ->> 'paid_inr')::numeric || ' > ' || (new_data ->> 'paid_inr')::numeric || ' by ' || (actor_name is not null) from public.record_history('vendor_bills', pg_temp.id('v')) where action = 'UPDATE'), '0 > 1000 by true');
-- a bank match put on and taken off
select pg_temp.back(); insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values (pg_temp.co('rks'), 'T-H1', 'A1', current_date, 1000, 'out', 'uncategorized', 'RTGS', 'SAMPLE HAULIERS', 'X', 'INR');
select pg_temp.be('sid', 'rks'); select pg_temp.keep('l', (public.bank_link_booking('T-H1', pg_temp.id('rf'), 1000, null, null, 'x') ->> 'link')::uuid); select public.bank_unlink(pg_temp.id('l'), 'wrong one');
select pg_temp.eq('match: made and removed', pg_temp.hist('bank_txn_links', pg_temp.id('l')), 2::bigint);
-- a rebate note cancelled, a line paid mark (no id of its own), a line invoice
select pg_temp.back(); insert into k_ select 'r', id from public.soa_rebate_invoices where tenant_id = pg_temp.co('rks') and status is distinct from 'Cancelled' limit 1;
update public.soa_rebate_invoices set cancel_reason = 'typed wrong' where id = pg_temp.id('r');
select pg_temp.eq('rebate note', (select count(*) from public.audit_log where record_id = pg_temp.id('r') and changed_at >= now()), (select count(*) from k_ where name = 'r'));
insert into public.ff_line_paid (ff_shipment_id, tenant_id, paid_on, marked_by_name) values (pg_temp.id('rf'), pg_temp.co('rks'), current_date - 1, 'Sample Clerk') on conflict (ff_shipment_id) do update set paid_on = excluded.paid_on - 5, marked_by_name = 'Sample Clerk';
select pg_temp.eq('line paid mark is under its booking', (select count(*) from public.audit_log where table_name = 'ff_line_paid' and record_id = pg_temp.id('rf') and changed_at >= now()), 1::bigint);
-- Kinetic: a slot cost, a container event
select pg_temp.be('sid'); select pg_temp.back();
insert into public.container_events (tenant_id, container_id, event_at, event, booking_id, port) select pg_temp.co('kinetic'), c.id, now(), 'hold', pg_temp.id('b'), 'INNSA' from public.containers c where c.tenant_id = pg_temp.co('kinetic') and c.fleet_status = 'available' limit 1;
select pg_temp.eq('container event', (select count(*) from public.audit_log where table_name = 'container_events' and new_data ->> 'booking_id' = pg_temp.id('b')::text and changed_at >= now()), 1::bigint);
-- what a reading job writes leaves nothing, and neither does a second look at the same thing
select pg_temp.back(); select set_config('request.jwt.claims', '', true);
insert into public.sales_purchase_docs (tenant_id, ff_shipment_id, path, file_name, vendor, uploaded_by, uploaded_by_name, confirmed_at, kind) values (pg_temp.co('rks'), pg_temp.id('rf'), pg_temp.file('t/h7.pdf'), 'h7.pdf', 'Sample Line', (select id from people_ where who = 'sud'), 'Sample Clerk', now(), 'local');
select pg_temp.keep('d', id) from public.sales_purchase_docs where file_name = 'h7.pdf';
update public.sales_purchase_docs set inv_total = 118, inv_read = '{"total":118}' where id = pg_temp.id('d');
select pg_temp.eq('the reader leaves no line', pg_temp.lines('sales_purchase_docs'), 0::bigint);
select pg_temp.be('sid', 'rks'); select pg_temp.back(); update public.sales_purchase_docs set inv_read = '{"total":119}' where id = pg_temp.id('d');
select pg_temp.eq('nor a new read', pg_temp.lines('sales_purchase_docs'), 0::bigint);
update public.sales_purchase_docs set vendor = 'Sample Line Two' where id = pg_temp.id('d'); select pg_temp.eq('a person''s change does', pg_temp.lines('sales_purchase_docs'), 1::bigint);
-- the jobs, twice
select set_config('request.jwt.claims', '', true); select public.rks_booking_upkeep(), public.kl_auto_close();
create temp table n1 as select count(*) c from public.audit_log; select public.rks_booking_upkeep(), public.kl_auto_close(); select pg_temp.eq('jobs run again: no new line', (select count(*) from public.audit_log), (select c from n1));
-- staff read none of it
select pg_temp.be('sud', 'rks'); select pg_temp.eq('staff: nothing from the bill', pg_temp.hist('vendor_bills', pg_temp.id('v')), 0::bigint); select pg_temp.eq('nor from the list', (select count(*) from public.audit_log), 0::bigint);
select pg_temp.be('chi'); select pg_temp.eq('nor at Kinetic', (select count(*) from public.audit_log), 0::bigint);
select pg_temp.back(); select pg_temp.switch('money_history', false); update public.container_events set note = 'x' where booking_id = pg_temp.id('b') and event = 'hold'; select pg_temp.eq('switched off: no line', pg_temp.lines('container_events'), (select count(*) from public.container_events where booking_id = pg_temp.id('b') and event = 'hold' and created_at >= now()));
-- a repair job's id is a text: it saves, and keeps its line
select pg_temp.back(); select pg_temp.switch('money_history', true); insert into public.mnr_jobs (id, tenant_id, data) values ('MR-SAMPLE-1', pg_temp.co('kinetic'), '{}'); update public.mnr_jobs set data = '{"a": 1}' where id = 'MR-SAMPLE-1';
select pg_temp.eq('repair job: two lines', (select count(*) from public.audit_log where table_name = 'mnr_jobs' and new_data ->> 'id' = 'MR-SAMPLE-1'), 2::bigint);
rollback;
