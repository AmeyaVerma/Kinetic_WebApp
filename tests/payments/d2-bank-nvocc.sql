-- D2 (3662, 3663): a bank line matched to an NVOCC proforma, a vendor invoice and a booking, and taken off again. Sample bank lines; nothing reads a bank.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) and exists (select 1 from public.booking_containers c where c.booking_id = b.id) order by created_at desc limit 1;
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values
  (pg_temp.co('kinetic'), 'T-IN', 'A1', current_date, 11800, 'in', 'uncategorized', 'NEFT SAMPLE IMPORTS PVT LTD', 'SAMPLE IMPORTS PVT LTD', 'UTR00000001', 'INR'),
  (pg_temp.co('kinetic'), 'T-IN2', 'A1', current_date, 500, 'in', 'uncategorized', 'NEFT ADVANCE', 'SAMPLE IMPORTS PVT LTD', 'UTR00000002', 'INR'),
  (pg_temp.co('kinetic'), 'T-OUT', 'A1', current_date, 5900, 'out', 'uncategorized', 'RTGS SAMPLE HAULIERS', 'SAMPLE HAULIERS', 'UTR00000003', 'INR');
select pg_temp.inv('PF', 'kinetic', pg_temp.id('b'), null, 10000);
select pg_temp.be('sid');
select pg_temp.keep('doc', public.kl_line_invoice_add(pg_temp.id('b'), 'haulage', pg_temp.file(pg_temp.co('kinetic') || '/purchase-bills/t/d2.pdf'), 'd2.pdf', 'Sample Hauliers', 'HH-1'));
select public.purchase_doc_details_set(pg_temp.id('doc'), '{"no":"HH-1","vendor":"Sample Hauliers","taxable":"5000","gst":"900","total":"5900","currency":"INR"}', true);
-- found by the NVOCC number
select pg_temp.yes('invoice search by NVOCC number', (select bool_or(x ->> 'booking_ref' = (select v from k_ where name = 'b')) from jsonb_array_elements(public.bank_invoice_search((select v from k_ where name = 'b'), 'INR')) x));
select pg_temp.eq('booking search finds the vendor invoice', (select x -> 'bills' -> 0 ->> 'bill_source' from jsonb_array_elements(public.bank_booking_search((select v from k_ where name = 'b'))) x limit 1), 'doc');
select pg_temp.eq('suggestion names the NVOCC booking', public.bank_match_state(current_date - 5) -> 'T-IN' -> 'suggestions' -> 0 ->> 'booking_ref', (select v from k_ where name = 'b'));
-- money in on the proforma
select pg_temp.keep('r', (public.bank_record_receipt('T-IN', pg_temp.id('PF'), 11800, null, null, null, 0, null, null, null) ->> 'link')::uuid);
select pg_temp.eq('the match shows the NVOCC number', public.bank_match_state(current_date - 5) -> 'T-IN' -> 'links' -> 0 ->> 'booking_ref', (select v from k_ where name = 'b'));
-- money out on the vendor invoice
select pg_temp.eq('vendor invoice paid', public.purchase_doc_pay(pg_temp.id('doc'), 'T-OUT', 5900), 'Payment linked.');
select pg_temp.eq('shows the NVOCC number', public.bank_match_state(current_date - 5) -> 'T-OUT' -> 'links' -> 0 ->> 'booking_ref', (select v from k_ where name = 'b'));
-- an advance on the booking itself
select pg_temp.keep('adv', (public.bank_link_booking('T-IN2', pg_temp.id('b'), 500, null, null, 'Advance') ->> 'link')::uuid);
select pg_temp.eq('the booking lists all three', jsonb_array_length(public.bank_links_for_booking(pg_temp.id('b'))), 3);
select pg_temp.no(format('select public.bank_link_booking(''T-IN2'', %L, 1, null, null, null)', pg_temp.id('b')), 'left to match');
-- taken off again
select public.bank_unlink(pg_temp.id('adv'), 'test'), public.bank_unlink(pg_temp.id('r'), 'test');
select pg_temp.eq('one left', jsonb_array_length(public.bank_links_for_booking(pg_temp.id('b'))), 1);
select pg_temp.eq('the invoice is due again', pg_temp.bal('PF'), 11800.00);
select pg_temp.eq('bank line free again', (public.bank_match_state(current_date - 5) -> 'T-IN' ->> 'left')::numeric, 11800.00);
select pg_temp.be('dha');
select pg_temp.no(format('select public.bank_link_booking(''T-IN2'', %L, 1, null, null, null)', pg_temp.id('b')), 'Only people who can see the bank lines');
-- switched off
select pg_temp.back(); select pg_temp.switch('bank_nvocc', false); select pg_temp.be('sid');
select pg_temp.no(format('select public.bank_link_booking(''T-IN2'', %L, 1, null, null, null)', pg_temp.id('b')), 'That booking does not exist');
select pg_temp.eq('off: no NVOCC booking in the search', jsonb_array_length(public.bank_booking_search((select v from k_ where name = 'b'))), 0);
rollback;
