-- D5 (3666): marked paid, but no bank line after 3 days. Admins only. Sample bank lines; nothing reads a bank.
begin;
\ir people.sql
insert into k_ select 'rf', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null order by created_at desc limit 1;
select pg_temp.be('sid'); select pg_temp.eq('Kinetic without a feed is told so', public.paid_no_bank_state(), '{"connected": false}'::jsonb);
select pg_temp.eq('and has no rows', (select count(*) from public.paid_no_bank_line()), 0::bigint);
select pg_temp.back();
update public.rks_check_settings set bank_from = current_date - 20 where tenant_id = pg_temp.co('rks');
create or replace function pg_temp.rcpt(n text, m text, ago int, r text, amt numeric default 1180) returns uuid language plpgsql as $$ declare v uuid := gen_random_uuid(); begin
  perform set_config('request.jwt.claims', '', true); perform pg_temp.inv('I' || n, 'rks', null, pg_temp.id('rf'), 1000, 'SAMPLE IMPORTS PVT LTD', 'Proforma', 'local', current_date - ago);
  insert into public.invoice_receipts (id, tenant_id, invoice_id, received_on, amount, tds_amount, currency, mode, reference, proof_path, created_at, created_by_name) values (v, pg_temp.co('rks'), pg_temp.id('I' || n), current_date - ago, amt, 0, 'INR', m, r, 'x/x.pdf', now() - make_interval(days => ago), 'Sample Clerk');
  perform pg_temp.keep(n, v, r); return v; end $$;
select pg_temp.rcpt('A4', 'Bank transfer', 4, 'UTR81000004'), pg_temp.rcpt('A2', 'Bank transfer', 2, 'UTR81000002'), pg_temp.rcpt('AC', 'Cash', 6, 'CASH-9'), pg_temp.rcpt('AV', 'Bank transfer', 6, 'UTR81000006'), pg_temp.rcpt('AB', 'Bank transfer', 7, 'UTR81000007'), pg_temp.rcpt('AO', 'Bank transfer', 40, 'UTR81000040');
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values
  (pg_temp.co('rks'), 'T-NB1', 'A1', current_date - 4, 1180, 'in', 'uncategorized', 'NEFT SAMPLE IMPORTS', 'SAMPLE IMPORTS PVT LTD', 'BANKSAYS1', 'INR'), (pg_temp.co('rks'), 'T-NB2', 'A1', current_date - 7, 1180, 'in', 'uncategorized', 'NEFT', 'SAMPLE', 'UTR81000007', 'INR'),
  (pg_temp.co('rks'), 'T-NB3', 'A1', current_date - 5, 5000, 'out', 'uncategorized', 'RTGS SAMPLE HAULIERS', 'SAMPLE HAULIERS', 'OUTREF1', 'INR');
insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, paid_inr, paid_at) values (pg_temp.co('rks'), pg_temp.id('rf'), 'SAMPLE HAULIERS', 'SB-1', current_date - 9, 5000, 'INR', 1, 5000, 'Paid', true, 5000, now() - interval '5 days');
select pg_temp.keep('vb', id) from public.vendor_bills where bill_no = 'SB-1';
insert into public.purchase_payments (tenant_id, bill_id, amount_inr, utr, paid_on, created_at) values (pg_temp.co('rks'), pg_temp.id('vb'), 5000, 'UTR82000001', current_date - 5, now() - interval '5 days');
select pg_temp.keep('pp', id) from public.purchase_payments where bill_id = pg_temp.id('vb');
select pg_temp.be('sid', 'rks');
select public.void_receipt(pg_temp.id('AV'), 'typed twice');
create or replace function pg_temp.has(n text) returns boolean language sql as $$ select exists (select 1 from public.paid_no_bank_line() x where x.id = pg_temp.id(n)) $$;
select pg_temp.eq('4 days ago', pg_temp.has('A4'), true), pg_temp.eq('2 days ago', pg_temp.has('A2'), false), pg_temp.eq('cash', pg_temp.has('AC'), false), pg_temp.eq('voided', pg_temp.has('AV'), false), pg_temp.eq('its UTR is in the bank', pg_temp.has('AB'), false), pg_temp.eq('before the start', pg_temp.has('AO'), false), pg_temp.eq('payment to a vendor', pg_temp.has('pp'), true);
select pg_temp.yes('the older one is folded', exists (select 1 from jsonb_array_elements(public.paid_no_bank_state() -> 'older') x where x ->> 'id' = pg_temp.id('AO')::text));
select pg_temp.eq('cash is counted by itself', (public.paid_no_bank_state() -> 'cash' ->> 'inr')::numeric, 1180.0);
-- Match: ties the payment, makes no second one; removing it brings it back and the payment stays
select pg_temp.eq('best bank line first', public.paid_line_candidates('receipt', pg_temp.id('A4')) -> 0 ->> 'txn_id', 'T-NB1');
select pg_temp.no('select public.paid_line_match(''receipt'', pg_temp.id(''A4''), ''T-NB3'')', 'Pick money received');
select public.paid_line_match('receipt', pg_temp.id('A4'), 'T-NB1');
select pg_temp.eq('gone after the match', pg_temp.has('A4'), false); select pg_temp.eq('still one payment', (select count(*) from public.invoice_receipts where invoice_id = pg_temp.id('IA4')), 1::bigint);
select pg_temp.no('select public.paid_line_match(''receipt'', pg_temp.id(''A4''), ''T-NB1'')', 'not on the list');
select public.bank_unlink((select id from public.bank_txn_links where receipt_id = pg_temp.id('A4') and removed_at is null), 'wrong line');
select pg_temp.eq('back again', pg_temp.has('A4'), true); select pg_temp.yes('the payment was not voided', (select voided_at is null from public.invoice_receipts where id = pg_temp.id('A4')));
select public.paid_line_match('purchase', pg_temp.id('pp'), 'T-NB3'); select pg_temp.eq('vendor payment matched', pg_temp.has('pp'), false);
-- a bill paid in two parts: the bank line of one part does not hide the other
select pg_temp.back();
insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, paid_inr, paid_at) values (pg_temp.co('rks'), pg_temp.id('rf'), 'SAMPLE HAULIERS', 'SB-2', current_date - 9, 5000, 'INR', 1, 5000, 'Paid', true, 5000, now() - interval '5 days');
select pg_temp.keep('vb2', id) from public.vendor_bills where bill_no = 'SB-2';
insert into public.purchase_payments (tenant_id, bill_id, amount_inr, utr, paid_on, created_at) values (pg_temp.co('rks'), pg_temp.id('vb2'), 3000, 'UTR82000003', current_date - 6, now() - interval '6 days'), (pg_temp.co('rks'), pg_temp.id('vb2'), 2000, 'UTR82000002', current_date - 5, now() - interval '5 days');
select pg_temp.keep('pp3', id) from public.purchase_payments where utr = 'UTR82000003'; select pg_temp.keep('pp2', id) from public.purchase_payments where utr = 'UTR82000002';
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values (pg_temp.co('rks'), 'T-NB4', 'A1', current_date - 5, 2000, 'out', 'uncategorized', 'RTGS SAMPLE HAULIERS', 'SAMPLE HAULIERS', 'OUTREF2', 'INR'), (pg_temp.co('rks'), 'T-NB5', 'A1', current_date - 6, 3000, 'out', 'uncategorized', 'RTGS SAMPLE HAULIERS', 'SAMPLE HAULIERS', 'OUTREF3', 'INR');
select pg_temp.be('sid', 'rks');
select public.paid_line_match('purchase', pg_temp.id('pp2'), 'T-NB4'); select pg_temp.eq('the matched part is off', pg_temp.has('pp2'), false), pg_temp.eq('the other part stays on', pg_temp.has('pp3'), true);
select public.bank_link_booking('T-NB5', pg_temp.id('rf'), 3000, 'erp', pg_temp.id('vb2')::text, null); select pg_temp.eq('matched as a bill in the bank window: off too', pg_temp.has('pp3'), false);
-- This is right, with a reason
select pg_temp.no('select public.paid_line_right(''receipt'', pg_temp.id(''A4''), '' '')', 'Say why');
select public.paid_line_right('receipt', pg_temp.id('A4'), 'Came into another account'); select pg_temp.eq('off the list', pg_temp.has('A4'), false);
select pg_temp.eq('the reason is kept', public.paid_no_bank_state() -> 'right' -> 0 ->> 'reason', 'Came into another account');
select public.paid_line_right('receipt', pg_temp.id('A4'), '', true); select pg_temp.eq('put back', pg_temp.has('A4'), true);
-- nobody but an Admin, and not at Fedrex
select pg_temp.be('sud', 'rks'); select pg_temp.no('select * from public.paid_no_bank_line()', 'Only an Admin'); select pg_temp.no('select public.paid_no_bank_state()', 'Only an Admin'); select pg_temp.no('select public.paid_line_right(''receipt'', pg_temp.id(''A4''), ''because'')', 'Only an Admin');
select pg_temp.eq('nor the reasons', (select count(*) from public.paid_line_ok), 0::bigint);
select pg_temp.be('sid', 'fedrex'); select pg_temp.no('select public.paid_no_bank_state()', 'Only an Admin');
select pg_temp.back(); select pg_temp.switch('no_bank_line', false); select pg_temp.be('sid'); select pg_temp.no('select public.paid_no_bank_state()', 'Only an Admin');
rollback;
