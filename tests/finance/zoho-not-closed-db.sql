-- kr/109 (4060): the list "Not closed in Zoho" in all three companies: who sees which part, what is on it, and "entered in Zoho" by hand. On a LOCAL copy; everything is taken back.
begin;
\ir ../payments/people.sql
set local session_replication_role = replica;
insert into public.zoho_connections (tenant_id, connected) values (pg_temp.co('rks'), true) on conflict (tenant_id) do update set connected = true;
delete from public.zoho_connections where tenant_id in (pg_temp.co('kinetic'), '20a3e5df-6695-4991-9d50-5f7cadbd57f8');
delete from public.zoho_books_docs; delete from public.zoho_bank_txns;
insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, party_name, doc_date, due_date, status, currency, exchange_rate, total, balance, match_state) values
  (pg_temp.co('rks'), 'invoice', 'N1', 'TEST-N1', 'TEST A', current_date - 40, current_date - 25, 'overdue', 'INR', 1, 1000, 1000, 'none'), (pg_temp.co('rks'), 'invoice', 'N2', 'TEST-N2', 'TEST A', current_date - 40, current_date, 'paid', 'INR', 1, 1000, 0, 'none'),
  (pg_temp.co('rks'), 'invoice', 'N3', 'TEST-N3', 'TEST A', current_date, null, 'draft', 'USD', 90, 10, 10, 'none'), (pg_temp.co('rks'), 'bill', 'B1', 'TEST-B1', 'TEST LINE', current_date - 9, current_date + 5, 'open', 'INR', 1, 500, 200, 'none'),
  (pg_temp.co('rks'), 'bill', 'B2', 'TEST-B2', 'TEST LINE', current_date - 9, null, 'void', 'INR', 1, 500, 500, 'none');
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, removed_at) values (pg_temp.co('rks'), 'T1', 'A', current_date - 3, 77, 'in', 'uncategorized', null),
  (pg_temp.co('rks'), 'T2', 'A', current_date - 3, 77, 'in', 'matched', null), (pg_temp.co('rks'), 'T3', 'A', current_date - 3, 77, 'in', 'uncategorized', now());
insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, customer_name, subtotal, total, status, gst_mode) select '20a3e5df-6695-4991-9d50-5f7cadbd57f8', (select code from public.cfs_partners limit 1), 'TEST-FXN-' || g, current_date - g, 'TEST IMPORTER', 100, 118, 'issued', 'intra' from generate_series(1, 2) g;
set local session_replication_role = origin;

select pg_temp.be('sid', 'rks');
select pg_temp.eq('RKS: open, draft; not paid', (select string_agg(number, ',' order by number) from public.zoho_not_closed() where part = 'inv_open'), 'TEST-N1,TEST-N3');
select pg_temp.eq('a dollar draft in rupees', (select open_inr from public.zoho_not_closed() where doc_id = 'N3'), 900.00);
select pg_temp.eq('days after the due date', (select days_open from public.zoho_not_closed() where doc_id = 'N1') between 24 and 26, true);
select pg_temp.eq('the bill with what is left, no void one', (select string_agg(number || ' ' || open_amount, ',') from public.zoho_not_closed() where part = 'bill_open'), 'TEST-B1 200');
select pg_temp.eq('one bank line, not the matched or removed', (select count(*) from public.zoho_not_closed() where part = 'bank'), 1::bigint);
select pg_temp.eq('nothing to tick by hand while Zoho is connected', (select count(*) from public.zoho_not_closed() where can_mark), 0::bigint);
select pg_temp.no($$select public.zoho_mark_entered('inv_missing', 'x', '1')$$, 'Zoho is connected');
select pg_temp.no($$select * from public.zoho_entered_marks$$, 'permission denied');
select pg_temp.be('dha', 'rks'); select pg_temp.no('select * from public.zoho_not_closed()', 'do not have access');

select pg_temp.be('sid', 'kinetic');
select pg_temp.eq('Kinetic sees nothing of RKS', (select count(*) from public.zoho_not_closed() where number like 'TEST-%' and part in ('inv_open', 'bill_open', 'bank')), 0::bigint);
select pg_temp.back();
create or replace function pg_temp.fx() returns uuid language sql as $$ select '20a3e5df-6695-4991-9d50-5f7cadbd57f8'::uuid $$;
select pg_temp.eq('the company kind of Fedrex', (select pg_temp.co(company_kind) from public.tenants where id = pg_temp.fx()), pg_temp.fx());
create temp table fxk as select company_kind k from public.tenants where id = pg_temp.fx(); grant select on fxk to public;
select pg_temp.be('sid', (select k from fxk));
select pg_temp.eq('Fedrex: issued and not in Zoho', (select count(*) from public.zoho_not_closed() where number like 'TEST-FXN-%' and can_mark), 2::bigint);
select pg_temp.no($$select public.zoho_mark_entered('inv_missing', (select doc_id from public.zoho_not_closed() where number = 'TEST-FXN-1'), ' ')$$, 'Type the number');
select public.zoho_mark_entered('inv_missing', (select doc_id from public.zoho_not_closed() where number = 'TEST-FXN-1'), 'INV-9');
select pg_temp.eq('ticked off: gone', (select string_agg(number, ',') from public.zoho_not_closed() where number like 'TEST-FXN-%'), 'TEST-FXN-2');
select pg_temp.back(); select pg_temp.eq('its Zoho number is kept on the invoice', (select zoho_ref from public.cfs_invoices where invoice_no = 'TEST-FXN-1'), 'INV-9');
rollback;
