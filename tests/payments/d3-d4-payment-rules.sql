-- D3 and D4 (3664, 3665): old dates, money from somebody else, and cash of Rs 2,00,000 or more. RKS, Kinetic and Fedrex.
begin;
\ir people.sql
create or replace function pg_temp.pay(n text, amt numeric, m text default 'Bank transfer', ref text default null, d date default current_date, why text default null) returns void language plpgsql as $$
declare a jsonb := jsonb_build_object('p_invoice', pg_temp.id(n), 'p_on', d, 'p_amount', amt, 'p_mode', m, 'p_reference', coalesce(ref, 'REF' || md5(random()::text)), 'p_tds', 0, 'p_tds_cert', '', 'p_proof_path', public.auth_tenant_id() || '/receipts/x.pdf', 'p_proof_name', 'x.pdf', 'p_note', ''); begin
  if why is null then perform public.record_receipt((a ->> 'p_invoice')::uuid, d, amt, m, a ->> 'p_reference', 0, '', a ->> 'p_proof_path', 'x.pdf', ''); else perform public.pay_with_reason('record_receipt', a, why); end if; end $$;
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) order by created_at desc limit 1;
update public.bookings set booking_party_name = 'SAMPLE BOOKERS LLP', shipper = E'SAMPLE SHIPPERS PVT LTD\nPLOT 1', consignee = E'BLUEMOON CONSIGNEE LTD\nROAD 2' where id = pg_temp.id('b');
insert into k_ select 'rf', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null order by created_at desc limit 1;

-- D3: more than 60 days before the proforma
select pg_temp.inv('P1', 'kinetic', pg_temp.id('b'), null, 100000), pg_temp.inv('P2', 'kinetic', pg_temp.id('b'), null, 100000), pg_temp.inv('P3', 'kinetic', pg_temp.id('b'), null, 100000);
select pg_temp.be('sud');
select pg_temp.no('select pg_temp.pay(''P1'', 1000, d => current_date - 70)', 'Only an admin can record it');
select pg_temp.no('select pg_temp.pay(''P1'', 1000, d => current_date - 70, why => ''old advance'')', 'Only an admin can record it');
select pg_temp.pay('P1', 1000, d => current_date - 59);
select pg_temp.be('sid');
select pg_temp.no('select pg_temp.pay(''P1'', 1000, d => current_date - 70)', 'more than 60 days before');
select pg_temp.pay('P1', 1000, d => current_date - 70, why => 'old advance, checked');
select pg_temp.eq('the reason is kept', (select check_reason from public.invoice_receipts where invoice_id = pg_temp.id('P1') and received_on = current_date - 70), 'old advance, checked');
-- money from somebody else, by the reference on the bank line
select pg_temp.back();
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency)
select pg_temp.co('kinetic'), x.id, 'A1', current_date, 50000, 'in', 'uncategorized', 'NEFT ' || x.p, x.p, x.r, 'INR' from (values ('T1', 'BLUEMOON CONSIGNEE LTD', 'UTR91000001'), ('T2', 'STRANGER TRADING CO', 'UTR91000002'), ('T3', 'SAMPLE IMPORTS PVT LTD', 'UTR91000003')) x(id, p, r);
select pg_temp.be('sud');
select pg_temp.pay('P2', 1000, ref => 'UTR91000001'); -- the consignee of the booking: nothing asked
select pg_temp.no('select pg_temp.pay(''P2'', 1000, ref => ''UTR91000002'')', 'This money came from STRANGER');
select pg_temp.pay('P2', 1000, ref => 'UTR91000002', why => 'sister company');
select pg_temp.eq('kept too', (select check_reason from public.invoice_receipts where invoice_id = pg_temp.id('P2') and reference = 'UTR91000002'), 'sister company');
select pg_temp.no('select pg_temp.pay(''P2'', 60000, ref => ''UTR91000003'')', 'shows only');
select pg_temp.pay('P2', 30000, ref => 'UTR91000003'), pg_temp.pay('P3', 20000, ref => 'UTR91000003'); -- one transfer, two invoices
select pg_temp.no('select pg_temp.pay(''P3'', 5000, ref => ''UTR91000003'')', 'is left');
-- switched off at Kinetic: as before
select pg_temp.back(); select pg_temp.switch('payment_checks', false); select pg_temp.be('sud');
select pg_temp.pay('P1', 1000, d => current_date - 80), pg_temp.pay('P2', 1000, ref => 'UTR91000002');
select pg_temp.back(); select pg_temp.switch('payment_checks', true);

-- D4: cash, at both companies, for staff and Admin
select pg_temp.inv('K1', 'kinetic', pg_temp.id('b'), null, 400000, 'SAMPLE CASH ONE'), pg_temp.inv('K2', 'kinetic', pg_temp.id('b'), null, 400000, 'Sample Cash One'), pg_temp.inv('K3', 'kinetic', pg_temp.id('b'), null, 400000, 'SAMPLE CASH TWO'), pg_temp.inv('KU', 'kinetic', pg_temp.id('b'), null, 5000, 'SAMPLE CASH USD', p_cur => 'USD', p_fx => 90),
       pg_temp.inv('R1', 'rks', null, pg_temp.id('rf'), 400000, 'SAMPLE CASH ONE'), pg_temp.inv('R2', 'rks', null, pg_temp.id('rf'), 400000, 'SAMPLE CASH ONE'), pg_temp.inv('F1', 'fedrex', null, null, 400000, 'SAMPLE CASH ONE');
create or replace function pg_temp.cash(who text, c text, a text, b text) returns void language plpgsql as $$ declare r uuid; begin
  perform pg_temp.be(who, c);
  perform pg_temp.no(format('select pg_temp.pay(%L, 200000, ''Cash'')', a), '2,00,000 or more');
  perform pg_temp.no(format('select pg_temp.pay(%L, 200000, ''Cash'', why => ''the owner said so'')', a), '2,00,000 or more');
  perform pg_temp.pay(a, 150000, 'Cash', 'C-1');
  perform pg_temp.no(format('select pg_temp.pay(%L, 60000, ''Cash'')', b), 'already recorded for');
  perform pg_temp.no(format('select pg_temp.pay(%L, 50000, ''Cash'', d => current_date - 3)', a), 'already taken in cash on this invoice');
  perform pg_temp.pay(b, 49999, 'Cash'); -- 1,99,999 in the day
  perform pg_temp.pay(b, 200000, 'Bank transfer');
  perform pg_temp.no(format('select pg_temp.pay(%L, 100, ''Other'', ''paid by cash'')', b), 'Choose Cash');
  select id into r from public.invoice_receipts where invoice_id = pg_temp.id(a) and reference = 'C-1'; perform public.void_receipt(r, 'typed twice');
  perform pg_temp.pay(a, 60000, 'Cash'); -- after the void it fits
  perform pg_temp.back(); delete from public.invoice_receipts where invoice_id in (pg_temp.id(a), pg_temp.id(b)); end $$;
select pg_temp.cash('sud', 'kinetic', 'K1', 'K2'), pg_temp.cash('sid', 'kinetic', 'K1', 'K2'), pg_temp.cash('sid', 'rks', 'R1', 'R2');
select pg_temp.be('sud', 'rks'); select pg_temp.no('select pg_temp.pay(''R1'', 200000, ''Cash'')', '2,00,000 or more');
select pg_temp.be('sud'); select pg_temp.pay('K3', 199999, 'Cash');
select pg_temp.no('select pg_temp.pay(''KU'', 2300, ''Cash'')', '2,00,000 or more'); select pg_temp.pay('KU', 2200, 'Cash'); -- 90 a dollar
select pg_temp.yes('said before it is saved', public.cash_problem(pg_temp.id('K3'), 1) like '%already taken in cash on this invoice%');
select pg_temp.eq('nothing to say', public.cash_problem(pg_temp.id('K1'), 5000), null::text);
-- an advance on the party's ledger, and a payment on an agent's statement
create or replace function pg_temp.advice() returns text language sql as $$ select pg_temp.co('rks')::text || '/receipts/advances/slip.pdf' $$;
select pg_temp.back(); insert into k_ select 'party', id, null from public.parties where tenant_id = pg_temp.co('rks') order by created_at limit 1;
insert into public.kyc_overrides (tenant_id, party_id, reason, granted_by, granted_by_name, expires_at) select pg_temp.co('rks'), pg_temp.id('party'), 'Test of the payment rules', p.id, 'Sample', now() + interval '30 days' from people_ p where who = 'sid'; -- KYC is not what is tested here
select pg_temp.be('sid', 'rks');
select pg_temp.no('select public.party_advance_add(pg_temp.id(''party''), ''Received'', current_date, ''INR'', 200000, 1, ''Cash'', ''C'', '''', pg_temp.advice())', '2,00,000 or more');
select public.party_advance_add(pg_temp.id('party'), 'Received', current_date, 'INR', 150000, 1, 'Cash', 'C', '', pg_temp.advice());
select pg_temp.no('select public.party_advance_add(pg_temp.id(''party''), ''Received'', current_date, ''INR'', 60000, 1, ''Cash'', ''C'', '''', pg_temp.advice())', 'in one day');
select pg_temp.no('select public.party_advance_add(pg_temp.id(''party''), ''Received'', current_date, ''INR'', 600, 1, ''Other'', ''C'', ''cash'', pg_temp.advice())', 'Choose Cash');
-- an advance taken in cash counts as cash on the invoice it is applied to, and its own words "cash" do not stop it
select pg_temp.back(); select pg_temp.inv('AD', 'rks', null, pg_temp.id('rf'), 300000); update public.invoices set party_id = pg_temp.id('party') where id = pg_temp.id('AD');
select pg_temp.be('sid', 'rks');
select public.party_advance_add(pg_temp.id('party'), 'Received', current_date - 5, 'INR', 150000, 1, 'Cash', 'cash slip 7', '', pg_temp.advice(), 'slip.pdf'), public.party_advance_add(pg_temp.id('party'), 'Received', current_date - 6, 'INR', 150000, 1, 'Cash', 'S8', '', pg_temp.advice());
create or replace function pg_temp.adv(r text) returns uuid language sql as $$ select id from public.party_advances where reference = r and party_id = pg_temp.id('party') $$;
select public.party_advance_apply(pg_temp.adv('cash slip 7'), pg_temp.id('AD'), 150000);
select pg_temp.eq('a cash advance is applied', pg_temp.bal('AD'), 204000.00);
select pg_temp.no('select public.party_advance_apply(pg_temp.adv(''S8''), pg_temp.id(''AD''), 50000)', 'cash on this invoice');
select pg_temp.no('select pg_temp.pay(''AD'', 50000, ''Cash'')', 'already taken in cash on this invoice');
select public.party_advance_apply(pg_temp.adv('S8'), pg_temp.id('AD'), 49999); select pg_temp.eq('up to the limit it is', pg_temp.bal('AD'), 154001.00);
-- 4005: the advice is uploaded once, with the advance, and each receipt made from it carries it
select pg_temp.eq('the receipt carries the advice', (select distinct proof_path from public.invoice_receipts where invoice_id = pg_temp.id('AD')), pg_temp.advice());
select pg_temp.no('select public.party_advance_add(pg_temp.id(''party''), ''Received'', current_date, ''INR'', 700, 1, ''UPI'', ''U1'', '''')', 'Upload the payment advice');
select pg_temp.no('select public.party_advance_add(pg_temp.id(''party''), ''Received'', current_date, ''INR'', 700, 1, ''UPI'', ''U1'', '''', ''elsewhere/receipts/a.pdf'')', 'not in the receipts folder');
select pg_temp.back(); insert into public.party_advances (tenant_id, party_id, direction, paid_on, amount, amount_inr, reference, bank_line) select pg_temp.co('rks'), pg_temp.id('party'), 'Received', current_date - 3, 500, 500, x, b from (values ('no advice', null), ('bank line', 'T1')) v(x, b);
select pg_temp.be('sid', 'rks');
select pg_temp.no('select public.party_advance_apply(pg_temp.adv(''no advice''), pg_temp.id(''AD''), 100)', 'has no payment advice');
select public.party_advance_apply(pg_temp.adv('bank line'), pg_temp.id('AD'), 100); select pg_temp.eq('one matched to a bank line is used', pg_temp.bal('AD'), 153901.00);
select pg_temp.eq('and the pass ends with it', coalesce(current_setting('app.bank_match', true), ''), '');
select pg_temp.back(); insert into k_ select 'st', id, null from public.agent_statements where tenant_id = pg_temp.co('rks') limit 1; update public.agent_statements set status = 'Draft' where id = pg_temp.id('st');
select pg_temp.be('sid', 'rks');
select pg_temp.no('select public.statement_add_payment(pg_temp.id(''st''), current_date, 5000, ''X1'', ''paid in cash'')', '2,00,000 or more');
select public.statement_add_payment(pg_temp.id('st'), current_date, 100, 'X1', 'paid in cash'), public.statement_add_payment(pg_temp.id('st'), current_date, 5000, 'X2', 'bank');
-- Fedrex as before
select pg_temp.be('sid', 'fedrex'); select pg_temp.pay('F1', 300000, 'Cash'), pg_temp.pay('F1', 100, 'Other', 'cash');
rollback;
