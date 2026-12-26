-- D6 (3667): an RKS Tax Invoice can be deleted only on the day it was made and only when it was never sent.
begin;
\ir people.sql
insert into k_ select 'rf', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null and booking_type = 'Import' order by created_at desc limit 1;
-- sets up a record without the guards for people
create or replace function pg_temp.raw(q text) returns void language plpgsql as $$ begin perform set_config('session_replication_role', 'replica', true); execute q; perform set_config('session_replication_role', 'origin', true); end $$;
create or replace function pg_temp.ti(n text) returns uuid language plpgsql as $$ declare v uuid := pg_temp.inv(n, 'rks', null, pg_temp.id('rf'), 1000, 'SAMPLE IMPORTS PVT LTD', 'Tax Invoice'); begin
  perform pg_temp.raw(format('insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, amount) values (%L, %L, 1, ''OCEAN FREIGHT'', 1, 1000, 1000)', pg_temp.co('rks'), v)); return v; end $$;
select pg_temp.ti('T1'), pg_temp.ti('T2'), pg_temp.ti('T3'), pg_temp.ti('T4'), pg_temp.ti('T5'), pg_temp.ti('T6');
select pg_temp.inv('DN', 'rks', null, pg_temp.id('rf'), 500, 'SAMPLE IMPORTS PVT LTD', 'Debit Note', p_against => pg_temp.id('T6'));
create or replace function pg_temp.del(n text, notsent boolean default true) returns text language sql as $$ select public.rks_admin_delete_invoice(pg_temp.id(n), 'Wrong booking', 'void', notsent) ->> 'number' $$;
-- made yesterday, one minute before midnight in India, and with today's typed date
select pg_temp.raw(format('update public.invoices set tax_invoice_at = ((now() at time zone ''Asia/Kolkata'')::date - interval ''1 minute'') at time zone ''Asia/Kolkata'' where id = %L; update public.invoices set tax_invoice_at = ((now() at time zone ''Asia/Kolkata'')::date + interval ''1 minute'') at time zone ''Asia/Kolkata'' where id = %L; update public.invoices set published_to_portal = true where id = %L', pg_temp.id('T2'), pg_temp.id('T1'), pg_temp.id('T4')));
select pg_temp.be('sid', 'rks');
select pg_temp.no('select pg_temp.del(''T1'', false)', 'Tick that this Tax Invoice was not sent');
select pg_temp.no('select public.rks_admin_delete_invoice(pg_temp.id(''T1''), ''Wrong booking'', ''void'')', 'Tick that this Tax Invoice was not sent');
select pg_temp.eq('made today, not sent: deleted', pg_temp.del('T1'), 'T-T1');
select pg_temp.yes('kept in the log', (select (snapshot ->> 'said_not_sent')::boolean from public.invoice_delete_log where invoice_id = pg_temp.id('T1')));
select public.restore_invoice(pg_temp.id('T1')); select pg_temp.yes('and can be restored', (select deleted_at is null from public.invoices where id = pg_temp.id('T1')));
select pg_temp.no('select pg_temp.del(''T2'')', 'only on the day it was made');
select public.log_send('whatsapp', 'invoices', pg_temp.id('T3'), 'Tax Invoice', 'T-T3', 'SAMPLE', null); select pg_temp.no('select pg_temp.del(''T3'')', 'sent by WhatsApp');
select pg_temp.no('select pg_temp.del(''T4'')', 'on the portal');
select pg_temp.yes('the box shows it first, with the Credit Note', public.rks_invoice_delete_preview(pg_temp.id('T4')) ->> 'blocked' like '%Credit Note%' and (public.rks_invoice_delete_preview(pg_temp.id('T4')) ->> 'credit_note')::boolean);
-- a send before it became a Tax Invoice was the proforma
select pg_temp.back(); insert into public.send_log (tenant_id, channel, table_name, record_id, kind, created_at) values (pg_temp.co('rks'), 'email', 'invoices', pg_temp.id('T5'), 'Proforma', now() - interval '3 days');
select pg_temp.be('sid', 'rks'); select pg_temp.eq('sent as a proforma only', public.rks_invoice_delete_preview(pg_temp.id('T5')) ->> 'blocked', null::text);
-- the step ticked by a person; one ticked by the ERP does not count
select pg_temp.back(); update public.ff_lifecycle_ticks set unticked_at = now() where ff_shipment_id = pg_temp.id('rf') and unticked_at is null and step_id in (select id from public.lifecycle_steps where code in ('imp_cust_freight_inv', 'imp_cust_local_inv'));
insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, ticked_by, ticked_by_name, ticked_at) select pg_temp.co('rks'), pg_temp.id('rf'), s.id, s.name, 'Import', current_date, null, 'Invoicing', now() from public.lifecycle_steps s where s.code = 'imp_cust_freight_inv' and s.tenant_id = pg_temp.co('rks') limit 1;
select pg_temp.be('sid', 'rks'); select pg_temp.eq('ticked by the ERP: still allowed', public.rks_invoice_delete_preview(pg_temp.id('T5')) ->> 'blocked', null::text);
select pg_temp.back(); update public.ff_lifecycle_ticks set ticked_by = (select id from people_ where who = 'sud'), ticked_by_name = 'Sample Clerk' where ff_shipment_id = pg_temp.id('rf') and unticked_at is null and ticked_at = now();
select pg_temp.be('sid', 'rks'); select pg_temp.no('select pg_temp.del(''T5'')', 'Sample Clerk marked the invoice as sent');
-- a debit note keeps its rule; staff never
select pg_temp.eq('debit note as before', public.rks_admin_delete_invoice(pg_temp.id('DN'), 'Raised in error', 'void') ->> 'number', 'T-DN');
select pg_temp.be('sud', 'rks'); select pg_temp.no('select pg_temp.del(''T6'')', 'Only an Admin'); select pg_temp.no('select public.rks_invoice_delete_preview(pg_temp.id(''T6''))', 'Only an Admin');
rollback;
