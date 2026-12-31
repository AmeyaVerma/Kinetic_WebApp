-- 4073: security deposits of RKS and Kinetic, and no DO at Kinetic without one. Real people, allowed and refused, on a LOCAL copy. Rolls back.
begin;
\i tests/payments/people.sql
create temp table d_ (k text primary key, j jsonb); grant all on d_ to public;
create function pg_temp.d(p text) returns uuid language sql as $$ select (j ->> 'id')::uuid from d_ where k = p $$;
create function pg_temp.left_(p text) returns numeric language sql security definer as $$ select public._deposit_left(pg_temp.d(p)) $$;
create function pg_temp.line(p_txn text, c text, p_dir text, p_amt numeric, p_ref text, p_on date) returns void language plpgsql security definer as $$ begin
  insert into public.zoho_bank_accounts (tenant_id, account_id, name) values (pg_temp.co(c), 'TEST-ACC', 'TEST-Bank') on conflict do nothing;
  insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency) values (pg_temp.co(c), p_txn, 'TEST-ACC', p_on, p_amt, p_dir, 'uncategorized', 'TEST NEFT ' || p_ref, 'TEST-Deposit Granites', p_ref, 'INR'); end $$;
set local session_replication_role = replica;
insert into public.parties (id, tenant_id, code, legal_name, display_name, party_type) select gen_random_uuid(), pg_temp.co(c), 'TEST-DEP', 'TEST-Deposit Granites Pvt. Ltd.', 'TEST-Deposit Granites', 'Local' from unnest(array['kinetic', 'rks']) c;
select pg_temp.keep('kp', (select id from public.parties where code = 'TEST-DEP' and tenant_id = pg_temp.co('kinetic'))); select pg_temp.keep('rp', (select id from public.parties where code = 'TEST-DEP' and tenant_id = pg_temp.co('rks')));
select pg_temp.keep('nv', (select b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and exists (select 1 from public.booking_containers c where c.booking_id = b.id)
  and not exists (select 1 from public.kl_delivery_orders d where d.booking_id = b.id) order by b.created_at desc limit 1));
select pg_temp.keep('kf', (select id from public.ff_shipments where tenant_id = pg_temp.co('kinetic') and booking_type = 'Import' and deleted_at is null and not coalesce(do_issued, false) order by created_at desc limit 1));
select pg_temp.keep('rf', (select id from public.ff_shipments where tenant_id = pg_temp.co('rks') and booking_type = 'Import' and deleted_at is null and not coalesce(do_issued, false) order by created_at desc limit 1));
select pg_temp.keep('rg', (select id from public.ff_shipments where tenant_id = pg_temp.co('rks') and deleted_at is null and coalesce(workflow_status, '') <> 'Cancelled' and id <> pg_temp.id('rf') limit 1));
update public.bookings set booking_party_id = pg_temp.id('kp')::text, booking_party_name = 'TEST-Deposit Granites' where id = pg_temp.id('nv');
update public.ff_shipments set booking_party_id = pg_temp.id('rp') where id = pg_temp.id('rf'); update public.ff_shipments set booking_party_id = pg_temp.id('kp') where id = pg_temp.id('kf');
set local session_replication_role = origin;
select pg_temp.inv('a', 'kinetic', pg_temp.id('nv'), null, 1000, 'TEST-Deposit Granites'); select pg_temp.inv('r', 'rks', null, pg_temp.id('rf'), 1000, 'TEST-Deposit Granites'); select pg_temp.inv('o', 'kinetic', null, pg_temp.id('kf'), 500, 'SOMEBODY ELSE');
set local session_replication_role = replica; update public.invoices set party_id = pg_temp.id('kp') where id = pg_temp.id('a'); update public.invoices set party_id = pg_temp.id('rp') where id = pg_temp.id('r'); update public.invoices set party_id = null where id = pg_temp.id('o'); set local session_replication_role = origin;

-- Kinetic: the DO waits, NVOCC and freight; the House BL does not
select pg_temp.be('sid');
select pg_temp.yes('NVOCC DO waits', public.kl_do_problem(pg_temp.id('nv')) like '%security deposit for this booking is not in yet%');
select pg_temp.no(format('select public.kl_issue_do(%L, %L, current_date + 7)', pg_temp.id('nv'), 'TEST'), 'security deposit');
select pg_temp.eq('no Admin pass on it', (select r ->> 'pass_do' from jsonb_array_elements(public.kl_release_state(pg_temp.id('nv')) -> 'rows') r where r ->> 'key' = 'deposit'), 'false');
select pg_temp.yes('freight DO waits', public.rks_do_release_block(pg_temp.id('kf')) like '%security deposit%');
select pg_temp.be('sid', 'rks'); select pg_temp.yes('RKS does not ask it', public.rks_do_release_block(pg_temp.id('rf')) not like '%security deposit%');

-- what is refused
select pg_temp.be('sid');
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 5000, ''Bank transfer'', ''TESTUTR0001'', null, null, null, null)', pg_temp.id('nv')), 'payment advice');
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date + 1, 5000, ''Bank transfer'', ''TESTUTR0001'', null, %L, ''a.pdf'', null)', pg_temp.id('nv'), pg_temp.co('kinetic') || '/receipts/a.pdf'), 'not in the future');
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 5000, ''Bank transfer'', '' '', null, %L, ''a.pdf'', null)', pg_temp.id('nv'), pg_temp.co('kinetic') || '/receipts/a.pdf'), 'UTR');
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 5000, ''Bank transfer'', ''TESTUTR0001'', null, %L, ''a.pdf'', null)', pg_temp.id('nv'), pg_temp.co('rks') || '/receipts/a.pdf'), 'receipts folder');
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 900000, ''Cash'', ''R1'', null, %L, ''a.pdf'', null)', pg_temp.id('nv'), pg_temp.co('kinetic') || '/receipts/a.pdf'), 'cannot be taken in cash');
select pg_temp.no(format('select public.security_deposit_add(%L, null, null, current_date, 5000, ''Cash'', ''R1'', null, null, null, null)', pg_temp.id('rf')), 'not found');
select pg_temp.no('select * from public.security_deposits', 'permission denied');
select pg_temp.be('dha'); select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 5000, ''Cash'', ''R1'', null, null, null, null)', pg_temp.id('nv')), 'records payments received');

-- recorded with the payment advice: in the profile, on the booking, the DO is free of it, and it is no payment
select pg_temp.be('sud');
insert into d_ select 'k1', public.security_deposit_add(null, pg_temp.id('nv'), null, current_date, 5000, 'Bank transfer', 'TESTUTR0001', null, pg_temp.co('kinetic') || '/receipts/a.pdf', 'a.pdf', 'TEST');
select pg_temp.yes('its number', (select j ->> 'no' from d_ where k = 'k1') ~ '^SD\d{4}-\d{4}$');
select pg_temp.eq('in the profile', (select count(*) from jsonb_array_elements(public.security_deposits_list(pg_temp.id('kp')))), 1::bigint);
select pg_temp.eq('on the booking', (public.security_deposits_list(null, null, pg_temp.id('nv')) -> 0 ->> 'left')::numeric, 5000.00);
select pg_temp.no(format('select public.security_deposit_add(null, %L, null, current_date, 5000, ''Bank transfer'', ''testutr0001'', null, %L, ''a.pdf'', null)', pg_temp.id('nv'), pg_temp.co('kinetic') || '/receipts/a.pdf'), 'already saved');
select pg_temp.be('sid'); select pg_temp.yes('the DO no longer asks', coalesce(public.kl_do_problem(pg_temp.id('nv')), '') not like '%security deposit%');
select pg_temp.yes('the ledger does not count it', not public.party_ledger(pg_temp.id('kp'))::text like '%TESTUTR0001%');
select pg_temp.eq('the invoice is as open as before', pg_temp.bal('a'), 1180.00);

-- used on an invoice
select pg_temp.eq('only his open invoices', (select jsonb_agg(x ->> 'id') from jsonb_array_elements(public.security_deposit_invoices(pg_temp.d('k1'))) x), jsonb_build_array(pg_temp.id('a')));
select pg_temp.no(format('select public.security_deposit_apply(%L, %L, 100)', pg_temp.d('k1'), pg_temp.id('o')), 'open invoice of this customer');
select pg_temp.no(format('select public.security_deposit_apply(%L, %L, 6000)', pg_temp.d('k1'), pg_temp.id('a')), 'is left of');
select public.security_deposit_apply(pg_temp.d('k1'), pg_temp.id('a'), 1180);
select pg_temp.eq('the invoice is paid', pg_temp.bal('a'), 0.00); select pg_temp.eq('the rest stays', pg_temp.left_('k1'), 3820.00);
select pg_temp.no(format('select public.security_deposit_void(%L, null, ''TEST wrong'')', pg_temp.d('k1')), 'Void that first');
-- given back
select pg_temp.no(format('select public.security_deposit_return(%L, current_date, 4000, ''Bank transfer'', ''TESTOUT1'', null, null, null, null)', pg_temp.d('k1')), 'is left of');
select pg_temp.no(format('select public.security_deposit_return(%L, current_date - 3, 100, ''Bank transfer'', ''TESTOUT1'', null, null, null, null)', pg_temp.d('k1')), 'before it came in');
select public.security_deposit_return(pg_temp.d('k1'), current_date, 3820, 'Bank transfer', 'TESTOUT1', null, null, null, null);
select pg_temp.eq('nothing left', pg_temp.left_('k1'), 0.00);
select pg_temp.yes('with nothing held the DO waits again', public.kl_do_problem(pg_temp.id('nv')) like '%security deposit%');
-- each step taken back
select public.security_deposit_void(pg_temp.d('k1'), (select (m ->> 'id')::uuid from jsonb_array_elements(public.security_deposits_list(pg_temp.id('kp')) -> 0 -> 'moves') m where m ->> 'kind' = 'invoice'), 'TEST taken back');
select pg_temp.eq('the invoice is open again', pg_temp.bal('a'), 1180.00); select pg_temp.eq('its part is back', pg_temp.left_('k1'), 1180.00);
select public.security_deposit_void(pg_temp.d('k1'), (select (m ->> 'id')::uuid from jsonb_array_elements(public.security_deposits_list(pg_temp.id('kp')) -> 0 -> 'moves') m where m ->> 'kind' = 'returned'), 'TEST taken back');
-- the payment voided on the invoice itself gives it back too
select public.security_deposit_apply(pg_temp.d('k1'), pg_temp.id('a'), 500); select pg_temp.eq('used', pg_temp.left_('k1'), 4500.00);
select pg_temp.back(); select pg_temp.keep('rc', (select id from public.invoice_receipts where invoice_id = pg_temp.id('a') and voided_at is null)); select pg_temp.be('sid');
select public.void_receipt(pg_temp.id('rc'), 'TEST'); select pg_temp.eq('back by itself', pg_temp.left_('k1'), 5000.00);
select public.security_deposit_return(pg_temp.d('k1'), current_date, 4800, 'Bank transfer', 'TESTOUT2', null, null, null, null);
select pg_temp.back(); select pg_temp.no(format('update public.invoice_receipts set voided_at = null where id = %L', pg_temp.id('rc')), 'cannot be put back');

-- the empty return: a date only once every box is back
select pg_temp.eq('boxes out: no date', public._deposit_empty_on(null, pg_temp.id('nv')), null) where exists (select 1 from public._kl_box_clock(pg_temp.id('nv')) where clock_end is null);
set local session_replication_role = replica; insert into public.container_activity_marks (tenant_id, booking_id, container_no, key, completed_at) select pg_temp.co('kinetic'), pg_temp.id('nv'), c.container_no, 'empty_return', now() - interval '2 days' from public._kl_box_clock(pg_temp.id('nv')) c;
select pg_temp.eq('NVOCC: every box marked back, no discharge date needed', public._deposit_empty_on(null, pg_temp.id('nv')) between current_date - 3 and current_date - 1, true); delete from public.ff_containers where ff_shipment_id = pg_temp.id('kf');
insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, empty_dropoff_on) values (pg_temp.co('kinetic'), pg_temp.id('kf'), 'TEST0000001', current_date - 2), (pg_temp.co('kinetic'), pg_temp.id('kf'), 'TEST0000002', null);
select pg_temp.eq('one of two back', public._deposit_empty_on(pg_temp.id('kf'), null), null); update public.ff_containers set empty_dropoff_on = current_date - 1 where container_no = 'TEST0000002';
select pg_temp.eq('both back: the last day', public._deposit_empty_on(pg_temp.id('kf'), null), current_date - 1); set local session_replication_role = origin;

-- RKS: a line of the bank feed is the deposit
select pg_temp.line('TEST-T1', 'rks', 'in', 20000, 'TESTNEFT777001', current_date - 1); select pg_temp.line('TEST-T2', 'rks', 'out', 7000, 'TESTNEFT777002', current_date);
select pg_temp.be('sid', 'rks');
select pg_temp.no(format('select public.security_deposit_add(%L, null, null, null, 7000, null, null, ''TEST-T2'', null, null, null)', pg_temp.id('rf')), 'comes from money in');
select pg_temp.no(format('select public.security_deposit_add(%L, null, null, null, 25000, null, null, ''TEST-T1'', null, null, null)', pg_temp.id('rf')), 'is left to match');
insert into d_ select 'r1', public.security_deposit_add(pg_temp.id('rf'), null, null, null, 15000, null, null, 'TEST-T1', null, null, null);
select pg_temp.eq('its day and UTR come from the bank', (select (x ->> 'on') || ' ' || (x ->> 'reference') from jsonb_array_elements(public.security_deposits_list(null, pg_temp.id('rf'))) x), (current_date - 1)::text || ' TESTNEFT777001');
select pg_temp.eq('the rest of the line', (public.bank_match_state(current_date - 5) -> 'TEST-T1' ->> 'left')::numeric, 5000.00);
select pg_temp.no(format('select public.bank_unlink(%L, ''TEST'')', (public.bank_match_state(current_date - 5) -> 'TEST-T1' -> 'links' -> 0 ->> 'id')), 'Void it under Security deposits');
insert into d_ select 'r2', public.security_deposit_add(pg_temp.id('rg'), null, pg_temp.id('rp'), current_date, 1000, 'Cheque', 'TESTNEFT777001', null, pg_temp.co('rks') || '/receipts/a.pdf', 'a.pdf', null);
select pg_temp.eq('a typed UTR of the feed ties itself', (public.bank_match_state(current_date - 5) -> 'TEST-T1' ->> 'left')::numeric, 4000.00);
select public.security_deposit_apply(pg_temp.d('r1'), pg_temp.id('r'), 1180); select pg_temp.eq('RKS invoice paid', pg_temp.bal('r'), 0.00);
select public.security_deposit_return(pg_temp.d('r1'), null, 7000, null, null, 'TEST-T2', null, null, null); select pg_temp.eq('left at RKS', pg_temp.left_('r1'), 6820.00);
-- its invoice deleted with "keep as credit": back to the deposit, no second credit
select pg_temp.eq('no second credit', (public.rks_admin_delete_invoice(pg_temp.id('r'), 'TEST wrong invoice', 'credit', true) ->> 'credit_made')::int, 0); select pg_temp.eq('back to the deposit', pg_temp.left_('r1'), 8000.00);
select pg_temp.be('sid'); select pg_temp.eq('Kinetic does not see RKS', (select count(*) from jsonb_array_elements(public.security_deposits_list()) x where x ->> 'id' = pg_temp.d('r1')::text), 0::bigint);
select pg_temp.no(format('select public.security_deposit_void(%L, null, ''TEST'')', pg_temp.d('r1')), 'does not exist');

-- Fedrex: a deposit names a job order of that customer
select pg_temp.back(); set local session_replication_role = replica;
insert into public.cfs_customers (id, tenant_id, name, zoho_id) values (pg_temp.keep('fc', gen_random_uuid()), pg_temp.co('fedrex'), 'TEST-Fx Deposit', 'TEST-FXD'), (pg_temp.keep('fo', gen_random_uuid()), pg_temp.co('fedrex'), 'TEST-Fx Other', 'TEST-FXO');
insert into public.cfs_job_orders (id, tenant_id, partner_code, customer_id, customer_name) values (pg_temp.keep('fj', gen_random_uuid()), pg_temp.co('fedrex'), 'TEST', pg_temp.id('fc'), 'TEST-Fx Deposit');
set local session_replication_role = origin; select pg_temp.be('sid', 'fedrex');
select pg_temp.no(format('insert into public.cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, mode, reference, amount, job_order_id) values (%L, ''deposit'', %L, ''x'', current_date, ''Cash'', ''T1'', 100, %L)', pg_temp.co('fedrex'), pg_temp.id('fo'), pg_temp.id('fj')), 'not of this customer');
insert into public.cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, mode, reference, amount, job_order_id) values (pg_temp.co('fedrex'), 'deposit', pg_temp.id('fc'), 'x', current_date, 'Cash', 'T1', 100, pg_temp.id('fj'));
select pg_temp.eq('Fedrex deposit kept with its job order', (select count(*) from public.cfs_advances where job_order_id = pg_temp.id('fj')), 1::bigint);
rollback;
\echo security-deposit-db: all passed
