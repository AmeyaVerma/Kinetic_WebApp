-- D10 (3672): credit and debit notes on a Kinetic NVOCC booking follow RKS. 4054: a credit note is issued after an Admin's yes.
begin;
\ir people.sql
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
create or replace function pg_temp.note(n text, c text, k text, amt numeric, a text) returns void language plpgsql as $$ begin perform pg_temp.inv(n, c, (select booking_id from public.invoices where id = pg_temp.id(a)), (select ff_shipment_id from public.invoices where id = pg_temp.id(a)), amt, p_against => pg_temp.id(a));
  perform pg_temp.raw(format('update public.invoices set doc_kind = %L, bill_type = null where id = %L; insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, amount) values (%L, %L, 1, ''WAIVED CHARGE'', 1, %s, %s)', k, pg_temp.id(n), pg_temp.co(c), pg_temp.id(n), amt, amt)); end $$;
create or replace function pg_temp.raw(q text) returns void language plpgsql security definer as $$ declare r text := current_setting('role', true); begin execute 'select 1'; perform set_config('session_replication_role', 'replica', true); execute q; perform set_config('session_replication_role', 'origin', true); end $$;
create or replace function pg_temp.held() returns boolean language sql security definer as $$ select exists (select 1 from public._kl_release_rows(pg_temp.id('b')) where key = 'note:' || pg_temp.id('C1') and for_bl and not ok) $$;
select pg_temp.inv('T', 'kinetic', pg_temp.id('b'), null, 1000, p_kind => 'Tax Invoice');
select pg_temp.note('C1', 'kinetic', 'Credit Note', 1000, 'T'), pg_temp.note('C2', 'kinetic', 'Credit Note', 50, 'T'), pg_temp.note('D1', 'kinetic', 'Debit Note', 50, 'T');
create or replace function pg_temp.yes_to(n text) returns void language plpgsql as $$ begin perform pg_temp.be('sud'); perform public.request_note_approval(pg_temp.id(n), 'Rate correction'); perform pg_temp.be('seema');
  update public.approvals set status = 'Approved', decided_by = 'Seema', decided_at = now() where entity_type = 'invoice_note' and entity_id = pg_temp.id(n)::text and status = 'Pending'; perform pg_temp.be('sud'); end $$;
select pg_temp.be('sud');
select public.set_note_reason(pg_temp.id('C1'), 'Rate correction', null), public.set_note_reason(pg_temp.id('C2'), 'Rate correction', null), public.set_note_reason(pg_temp.id('D1'), 'Extra charge', null);
select pg_temp.no('select public.create_tax_invoice(pg_temp.id(''C1''))', 'needs an Admin'); select pg_temp.yes_to('C1');
select public.create_tax_invoice(pg_temp.id('C1')); select pg_temp.yes('issued after the yes', (select locked_at is not null from public.invoices where id = pg_temp.id('C1')));
select pg_temp.yes_to('C2'); select pg_temp.no('select public.create_tax_invoice(pg_temp.id(''C2''))', 'cannot be more than');
select public.create_tax_invoice(pg_temp.id('D1')); select pg_temp.yes('a debit note too', (select locked_at is not null from public.invoices where id = pg_temp.id('D1')));
-- the BL waits for an Admin's yes, and staff cannot give it
select pg_temp.eq('the House BL waits', pg_temp.held(), true); select pg_temp.no('select public.rks_credit_note_say_yes(pg_temp.id(''C1''))', 'Only an Admin');
select pg_temp.be('sid'); select public.rks_credit_note_say_yes(pg_temp.id('C1')); select pg_temp.eq('after the yes', pg_temp.held(), false);
select pg_temp.back(); select pg_temp.eq('one line in the history for the yes', (select count(*) from public.audit_log where table_name = 'rks_credit_note_yes' and record_id = pg_temp.id('C1')), 1::bigint);
-- switched off, and Fedrex: an approval first
select pg_temp.switch('notes_like_rks', false); select pg_temp.inv('T2', 'kinetic', pg_temp.id('b'), null, 1000, p_kind => 'Tax Invoice'); select pg_temp.note('C3', 'kinetic', 'Credit Note', 100, 'T2');
select pg_temp.be('sud'); select public.set_note_reason(pg_temp.id('C3'), 'Rate correction', null); select pg_temp.no('select public.create_tax_invoice(pg_temp.id(''C3''))', 'needs an Admin');
rollback;
