-- 4028: the same payment sent twice within minutes is refused, a repeated reference is not; and the check before a Tax Invoice names the papers of a Kinetic NVOCC booking.
begin;
\ir people.sql
create or replace function pg_temp.pay(n text, amt numeric, ref text, m text default 'Bank transfer', d date default current_date, why text default null) returns void language plpgsql as $$
declare a jsonb := jsonb_build_object('p_invoice', pg_temp.id(n), 'p_on', d, 'p_amount', amt, 'p_mode', m, 'p_reference', ref, 'p_tds', 0, 'p_tds_cert', '', 'p_proof_path', public.auth_tenant_id() || '/receipts/x.pdf', 'p_proof_name', 'x.pdf', 'p_note', ''); begin
  if why is null then perform public.record_receipt(pg_temp.id(n), d, amt, m, ref, 0, '', a ->> 'p_proof_path', 'x.pdf', ''); else perform public.pay_with_reason('record_receipt', a, why); end if; end $$;
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and jsonb_array_length(public._kl_docs_missing(b.id) -> 'missing') > 0 order by created_at desc limit 1;
insert into k_ select 'rf', id, ref from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null order by created_at desc limit 1;
select pg_temp.inv('R1', 'rks', null, pg_temp.id('rf'), 100000), pg_temp.inv('R2', 'rks', null, pg_temp.id('rf'), 100000), pg_temp.inv('K1', 'kinetic', pg_temp.id('b'), null, 100000);

-- RKS
select pg_temp.be('sud', 'rks');
select pg_temp.pay('R1', 50, 'TESTUTR0000001');
select pg_temp.no('select pg_temp.pay(''R1'', 50, ''TESTUTR0000001'')', 'already saved');
select pg_temp.no('select pg_temp.pay(''R1'', 50, '' testutr0000001 '')', 'already saved');
select pg_temp.no('select pg_temp.pay(''R1'', 50, ''TESTUTR0000001'', why => ''press again'')', 'already saved');
select pg_temp.pay('R1', 60, 'TESTUTR0000001'), pg_temp.pay('R1', 50, 'TESTUTR0000002'), pg_temp.pay('R2', 50, 'TESTUTR0000001'), pg_temp.pay('R1', 50, 'TESTUTR0000001', d => current_date - 1);
select pg_temp.eq('five payments stand', (select count(*)::int from public.invoice_receipts where invoice_id in (pg_temp.id('R1'), pg_temp.id('R2'))), 5);
-- voided by mistake: it can be recorded again at once; and after ten minutes nothing is asked
select pg_temp.back(); update public.invoice_receipts set voided_at = now(), void_reason = 'test' where invoice_id = pg_temp.id('R1') and amount = 60; select pg_temp.be('sud', 'rks');
select pg_temp.pay('R1', 60, 'TESTUTR0000001');
select pg_temp.back(); set local session_replication_role = replica; update public.invoice_receipts set created_at = now() - interval '11 minutes' where invoice_id = pg_temp.id('R1'); set local session_replication_role = origin; select pg_temp.be('sud', 'rks');
select pg_temp.pay('R1', 60, 'TESTUTR0000001');

-- Kinetic: the same, and its own question for a reason stays as it was
select pg_temp.be('sud', 'kinetic');
select pg_temp.pay('K1', 50, 'TESTUTR0000001');
select pg_temp.no('select pg_temp.pay(''K1'', 50, ''TESTUTR0000001'')', 'already saved');
select pg_temp.no('select pg_temp.pay(''K1'', 70, ''TESTUTR0000001'')', 'Say why it stands here twice');
select pg_temp.pay('K1', 70, 'TESTUTR0000001', why => 'paid in two parts');

-- the papers of an NVOCC booking: the check says what create_tax_invoice refuses
select pg_temp.back();
insert into k_ select 'want', null, (select string_agg(x || ' pending', ', ') from jsonb_array_elements_text(public._kl_docs_missing(pg_temp.id('b'), (select party_id from public.invoices where id = pg_temp.id('K1'))) -> 'missing') x);
select pg_temp.be('sud', 'kinetic');
select pg_temp.eq('papers named', (select string_agg(x, ', ') from jsonb_array_elements_text(public.rks_tax_invoice_check(pg_temp.id('K1')) -> 'docs') x), (select v from k_ where name = 'want'));
select pg_temp.be('dha', 'rks');
select pg_temp.eq('another company reads nothing', public.rks_tax_invoice_check(pg_temp.id('K1')), null::jsonb);

-- Fedrex: a customer's payment and a bill's
select pg_temp.back(); select set_config('request.jwt.claims', '', true);
set local session_replication_role = replica;
insert into k_ values ('FI', gen_random_uuid(), null), ('FB', gen_random_uuid(), null);
insert into public.cfs_invoices (id, tenant_id, partner_code, invoice_no, customer_name, status, subtotal, total) values (pg_temp.id('FI'), pg_temp.co('fedrex'), 'MSWC', 'TEST-D16', 'SAMPLE IMPORTS', 'issued', 1000, 1180);
insert into public.cfs_bills (id, tenant_id, bill_no, vendor_name, status, subtotal, total, net_payable) values (pg_temp.id('FB'), pg_temp.co('fedrex'), 'TEST-D16', 'SAMPLE VENDOR', 'approved', 1000, 1180, 1180);
set local session_replication_role = origin;
create function pg_temp.fr(amt numeric, m text default 'NEFT/RTGS', r text default 'TESTUTR0000009') returns void language sql as $$ insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, advice_path, paid_how) values (pg_temp.co('fedrex'), pg_temp.id('FI'), current_date, m, r, amt, 0, 'x', 'full') $$;
create function pg_temp.fb(amt numeric, m text default 'NEFT/RTGS', r text default 'TESTUTR0000009') returns void language sql as $$ insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, mode, reference, amount) values (pg_temp.co('fedrex'), pg_temp.id('FB'), current_date, m, r, amt) $$;
select pg_temp.fr(10); select pg_temp.no('select pg_temp.fr(10)', 'already recorded'); -- 3915, any amount
select pg_temp.fr(20, 'Cash', 'TEST-C1'); select pg_temp.no('select pg_temp.fr(20, ''Cash'', ''TEST-C1'')', 'already saved'); select pg_temp.fr(21, 'Cash', 'TEST-C1'); -- 4028, cash
select pg_temp.fb(10); select pg_temp.no('select pg_temp.fb(10)', 'already saved'); select pg_temp.no('select pg_temp.fb(11)', 'already recorded'); -- 3915, any amount
select pg_temp.fb(20, 'Cash', 'TEST-C1'); select pg_temp.no('select pg_temp.fb(20, ''Cash'', ''TEST-C1'')', 'already saved'); select pg_temp.fb(21, 'Cash', 'TEST-C1'); -- 4028, cash
rollback;
