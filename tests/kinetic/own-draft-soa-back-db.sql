-- SQL 4078: one's own Kinetic NVOCC draft can be deleted; an agent SOA can be taken back. As real people on a local copy; everything is rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/own-draft-soa-back-db.sql
begin;
\ir ../payments/people.sql
create temp table k (name text primary key, id uuid); grant all on k to authenticated;
insert into public.parties (id, tenant_id, code, display_name, legal_name, state, gst_none_confirmed_at) values ('00000000-0000-4000-8000-00000000d001', pg_temp.co('kinetic'), 'TEST-OD', 'TEST-Own draft', 'TEST-Own draft', 'Maharashtra', now());
insert into public.bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, freight_terms, container_type, container_qty) values
  ('00000000-0000-4000-8000-00000000d0b1', pg_temp.co('kinetic'), 'TEST-OD-1', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', '2026-10-05', 'Prepaid', '20GP', 1);
create function pg_temp.draft(n text) returns void language sql as $$ insert into k select n, public.save_invoice(jsonb_build_object('doc_type', 'sales', 'booking_id', '00000000-0000-4000-8000-00000000d0b1', 'party_id', '00000000-0000-4000-8000-00000000d001',
  'currency', 'INR', 'bill_type', 'local', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Documentation', 'qty', 1, 'rate', 1000, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 18)))) $$;
create function pg_temp.del(n text, why text default 'Raised in error') returns text language sql as $$ select format('select public.delete_invoice(%L, %L)', (select id from k where name = n), why) $$;

-- 1. the person who made the draft
select pg_temp.be('sud'); select pg_temp.draft('own'), pg_temp.draft('mailed'), pg_temp.draft('asked');
select pg_temp.yes('the maker may delete it', public.my_draft_deletable((select id from k where name = 'own')));
select pg_temp.no(pg_temp.del('own', ''), 'reason');
select pg_temp.be('chi');
select pg_temp.eq('somebody else may not', public.my_draft_deletable((select id from k where name = 'own')), false);
select pg_temp.no(pg_temp.del('own'), 'Only an Admin');
select pg_temp.back();
-- a name in created_by gives no right: the audit log says who made it
select set_config('app.erp_invoice_fn', '1', true); update public.invoices set created_by = (select name from public.profiles where id = (select id from people_ where who = 'chi')) where id = (select id from k where name = 'own'); select set_config('app.erp_invoice_fn', '', true);
select pg_temp.be('chi'); select pg_temp.no(pg_temp.del('own'), 'Only an Admin');
select pg_temp.back();
insert into public.send_log (tenant_id, table_name, record_id, channel) select pg_temp.co('kinetic'), 'invoices', id, 'email' from k where name = 'mailed';
insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, status, fingerprint, sent_by) select pg_temp.co('kinetic'), id, 'Proforma', 'Withdrawn', 'x', (select id from people_ where who = 'sud') from k where name = 'asked';
select pg_temp.be('sud');
select pg_temp.no(pg_temp.del('mailed'), 'sent to the customer');
select pg_temp.no(pg_temp.del('asked'), 'sent for approval before');
select public.delete_invoice((select id from k where name = 'own'), 'Duplicate of another invoice');
select pg_temp.be('sid'); select public.restore_invoice((select id from k where name = 'own'));
select public.delete_invoice((select id from k where name = 'mailed'), 'Raised in error');
select pg_temp.back(); select pg_temp.eq('an Admin brought it back, and may delete the sent one', (select string_agg(k.name || ' ' || (i.deleted_at is null), ', ' order by k.name) from k join public.invoices i on i.id = k.id), 'asked true, mailed false, own true');

-- 2. the agent SOA
insert into public.agents (id, tenant_id, name, code, country, status) values ('00000000-0000-4000-8000-00000000d0a1', pg_temp.co('kinetic'), 'TEST-Agent', 'TSB', 'Oman', 'Active');
insert into public.kl_settlements (id, tenant_id, ref, agent_id, month, currency, status, sent_at) values
  ('00000000-0000-4000-8000-00000000d0c1', pg_temp.co('kinetic'), 'TEST-SOA-1', '00000000-0000-4000-8000-00000000d0a1', '2026-10-01', 'USD', 'sent', now()),
  ('00000000-0000-4000-8000-00000000d0c2', pg_temp.co('kinetic'), 'TEST-SOA-2', '00000000-0000-4000-8000-00000000d0a1', '2026-11-01', 'USD', 'sent', now());
insert into public.kl_settlement_lines (id, tenant_id, settlement_id, kind, side, charge, what, kinetic_due) values
  ('00000000-0000-4000-8000-00000000d0e1', pg_temp.co('kinetic'), '00000000-0000-4000-8000-00000000d0c1', 'manual', 'Export', 'x', 'TEST line', 10),
  ('00000000-0000-4000-8000-00000000d0e2', pg_temp.co('kinetic'), '00000000-0000-4000-8000-00000000d0c2', 'manual', 'Export', 'x', 'TEST line', 10);
create function pg_temp.back_(n text, why text default 'Wrong rate on a line') returns text language sql as $$ select format('select public.kl_settlement_take_back(%L, %L)', '00000000-0000-4000-8000-00000000d0c' || n, why) $$;
select pg_temp.be('sud'); select pg_temp.no(pg_temp.back_('2'), '');
select pg_temp.be('sid', 'rks'); select pg_temp.no(pg_temp.back_('2'), '');
select pg_temp.be('sid');
select pg_temp.no(pg_temp.back_('2', ' '), 'why');
select pg_temp.no(pg_temp.back_('1'), 'TEST-SOA-2 was sent after this one');
select public.kl_settlement_agent_answer('00000000-0000-4000-8000-00000000d0e2', false, 'wrong'); select pg_temp.no(pg_temp.back_('2'), 'answered a line');
select pg_temp.back(); update public.kl_settlement_lines set agent_says = 'pending', dispute_at = null, dispute_note = null where id = '00000000-0000-4000-8000-00000000d0e2';
select pg_temp.be('sid'); select public.kl_settlement_take_back('00000000-0000-4000-8000-00000000d0c2', ' Wrong rate on a line ');
select pg_temp.no(pg_temp.back_('2'), 'draft already');
select pg_temp.eq('the reason is kept', public.kl_settlement_sheet('00000000-0000-4000-8000-00000000d0c2') -> 'taken_back' ->> 'reason', 'Wrong rate on a line');
select pg_temp.eq('a draft again, not sent', public.kl_settlement_sheet('00000000-0000-4000-8000-00000000d0c2') ->> 'status' || coalesce(public.kl_settlement_sheet('00000000-0000-4000-8000-00000000d0c2') ->> 'sent_at', ' -'), 'draft -');
select public.kl_settlement_take_back('00000000-0000-4000-8000-00000000d0c1', 'Wrong month');
select pg_temp.back(); update public.kl_settlements set status = 'finalised' where id = '00000000-0000-4000-8000-00000000d0c1';
select pg_temp.be('sid'); select pg_temp.no(pg_temp.back_('1'), 'finalised');
rollback;
