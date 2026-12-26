-- D9 (3671): "Payment received" follows the invoices, freight and NVOCC, and never disagrees with the release card.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) and coalesce(is_test, false) = false and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
insert into k_ select 'f', id, ref from public.ff_shipments f where tenant_id = pg_temp.co('kinetic') and deleted_at is null and booking_type = 'Import' and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by created_at desc limit 1;
insert into k_ select 'rf', id, ref from public.ff_shipments f where tenant_id = pg_temp.co('rks') and deleted_at is null and booking_type = 'Import' and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by created_at desc limit 1;
create or replace function pg_temp.pay(n text, amt numeric, d date default current_date) returns uuid language sql as $$ select (public.record_receipt(pg_temp.id(n), d, amt, 'Bank transfer', 'REF' || md5(random()::text), 0, '', public.auth_tenant_id() || '/receipts/x.pdf', 'x.pdf', '') ->> 'receipt')::uuid $$;
create or replace function pg_temp.nv() returns text language sql security definer as $$ select coalesce((completed_at at time zone 'Asia/Kolkata')::date::text, 'off') || ' ' || coalesce(completed_by, '') from public.booking_milestones where booking_id = pg_temp.id('b') and key = 'lc_payment_received' $$;
create or replace function pg_temp.fr(n text) returns text language sql security definer as $$ select t.done_on::text from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.ff_shipment_id = pg_temp.id(n) and s.code = 'imp_payment' and t.unticked_at is null $$;
create or replace function pg_temp.card() returns boolean language sql security definer as $$ select bool_and(ok) from public._kl_release_rows(pg_temp.id('b')) where key like 'inv:%' $$;
-- NVOCC
select pg_temp.inv('P1', 'kinetic', pg_temp.id('b'), null, 1000);
select pg_temp.eq('an unpaid proforma: no tick', pg_temp.nv(), null::text);
select pg_temp.be('sud'); select pg_temp.keep('r', pg_temp.pay('P1', 1180, current_date - 2));
select pg_temp.eq('paid: ticked with the payment date', pg_temp.nv(), (current_date - 2)::text || ' Invoicing'); select pg_temp.eq('and the card says paid', pg_temp.card(), true);
select pg_temp.inv('P2', 'kinetic', pg_temp.id('b'), null, 500);
select pg_temp.eq('a new unpaid one: taken off', pg_temp.nv(), 'off '); select pg_temp.eq('the card agrees', pg_temp.card(), false);
select pg_temp.back(); select pg_temp.yes('and says why', (select note like '%T-P2%' from public.booking_milestones where booking_id = pg_temp.id('b') and key = 'lc_payment_received'));
select pg_temp.be('sid'); select pg_temp.pay('P2', 590, current_date - 1); select pg_temp.eq('both paid', pg_temp.nv(), (current_date - 1)::text || ' Invoicing');
select public.void_receipt(pg_temp.id('r'), 'typed twice'); select pg_temp.eq('payment voided: off', pg_temp.nv(), 'off ');
-- old drafts from before the ERP count as paid
select pg_temp.back(); set local session_replication_role = replica; update public.invoices set made_in_erp = false, doc_kind = 'Tax Invoice', status = 'Draft' where id = pg_temp.id('P1'); set local session_replication_role = origin;
select public._kl_payment_step_sync(pg_temp.id('b')); select pg_temp.eq('an old draft does not hold it', pg_temp.nv(), (current_date - 1)::text || ' Invoicing');
-- a person's own tick stays his while everything is paid
update public.booking_milestones set completed_by = 'Sample Clerk', completed_at = now() - interval '9 days' where booking_id = pg_temp.id('b') and key = 'lc_payment_received'; select public._kl_payment_step_sync(pg_temp.id('b')); select pg_temp.yes('his name stays', pg_temp.nv() like '%Sample Clerk');
-- settled by a credit note: the step waits for the Admin's yes, as the card does
insert into k_ select 'b2', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) and coalesce(is_test, false) = false and id <> pg_temp.id('b') and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
create or replace function pg_temp.nv2() returns text language sql security definer as $$ select coalesce((completed_at at time zone 'Asia/Kolkata')::date::text, 'off') || ' ' || coalesce(completed_by, '') from public.booking_milestones where booking_id = pg_temp.id('b2') and key = 'lc_payment_received' $$;
select pg_temp.inv('T1', 'kinetic', pg_temp.id('b2'), null, 1000, p_kind => 'Tax Invoice'), pg_temp.inv('C1', 'kinetic', pg_temp.id('b2'), null, 500, p_kind => 'Credit Note', p_against => pg_temp.id('T1'));
select pg_temp.be('sud'); select pg_temp.pay('T1', 590); select pg_temp.eq('a credit note without a yes: no tick', pg_temp.nv2(), null::text);
select pg_temp.be('sid'); select public.rks_credit_note_say_yes(pg_temp.id('C1')); select pg_temp.eq('with the yes: ticked', pg_temp.nv2(), current_date::text || ' Invoicing');
select public.rks_credit_note_say_yes(pg_temp.id('C1'), false); select pg_temp.eq('the yes taken back: off', pg_temp.nv2(), 'off '); select pg_temp.back();
-- Kinetic freight, and RKS as before
select pg_temp.inv('F1', 'kinetic', null, pg_temp.id('f'), 1000), pg_temp.inv('R1', 'rks', null, pg_temp.id('rf'), 1000);
select pg_temp.be('sid'); select pg_temp.keep('fr', pg_temp.pay('F1', 1180, current_date - 3)); select pg_temp.eq('freight: ticked', pg_temp.fr('f'), (current_date - 3)::text);
select pg_temp.inv('F2', 'kinetic', null, pg_temp.id('f'), 100); select pg_temp.eq('a new unpaid one: off', pg_temp.fr('f'), null::text);
select pg_temp.be('sid', 'rks'); select pg_temp.pay('R1', 1180); select pg_temp.eq('RKS as before', pg_temp.fr('rf'), current_date::text);
rollback;
