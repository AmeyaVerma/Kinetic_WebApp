-- SQL 3802, included by pay-db.sql between 3801 and its undo. docs/RKS_PORTAL_RULES.md gives the rule numbers.
set check_function_bodies = off;
create table public.tenants (id uuid primary key, portal_kinds text[] default '{customer}', portal_code text, name text); insert into tenants values (u(100), '{customer}', 'rks', 'RKS demo');
alter table public.portal_accounts add id uuid default gen_random_uuid(), add is_test boolean default false, add created_at timestamptz default now();
create table public.lifecycle_steps (id uuid primary key, code text); insert into lifecycle_steps values (u(912), 'imp_do_release_cha');
create table public.ff_lifecycle_ticks (ff_shipment_id uuid, step_id uuid, done_on date, unticked_at timestamptz, skipped boolean default false, note text, ticked_by uuid default auth.uid(), ticked_at timestamptz default clock_timestamp());
alter table public.ff_shipments add is_test boolean default false, add is_consol_parent boolean default false, add deleted_at timestamptz, add created_at timestamptz default now(), add lc_closed boolean default false, add closed_at timestamptz,
  add on_hold boolean default false, add hold_reason text, add do_issued boolean default false, add house_doc_version int default 0, add arrival_notice_sent boolean default false, add departed boolean, add eta date, add etd date, add pod_eta date,
  add pol_etd date, add booking_type text, add mode text, add customer_reference text, add origin text, add fpod text, add fpod_eta date, add workflow_status text, add lc_stage text, add hbl_no text, add line_name text, add vessel_name text,
  add voyage_no text, add shipper text, add consignee text, add notify_party text, add commodity text, add packages int, add package_type text, add gross_weight_kg numeric, add free_days int default 14, add container_type text, add number_of_containers int;
create table public.ff_containers (ff_shipment_id uuid, container_no text, size_type text, custom_seal_no text, seal_no text);
alter table public.ff_doc_files add if not exists storage_path text, add if not exists file_name text, add if not exists uploaded_at timestamptz;
alter table public.invoices add if not exists proforma_no text;
create or replace function public.rks_portal_is_test_login() returns boolean language sql stable as $$ select false $$;
create function public._rks_portal_slot_mine(t text) returns boolean language sql stable as $$ select true $$;
create function public._rks_portal_slot_ok(t text) returns boolean language sql stable as $$ select t in ('HBL', 'HBL_DRAFT', 'CAN', 'DO', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV') $$;
create function public._container_days(t uuid, b boolean, f uuid) returns table(last_day date, returned_on date) language sql stable as $$ select null::date, null::date where false $$;
create function public._detention_rows(t uuid, b boolean) returns table(ff_id uuid, ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days int, free_ends_on date, days_used int, days_left int, over_days int,
  expected numeric, currency text, risk text, risk_rank int) language sql stable as $$ select public.u(300), 'DEMO1', 'DEMU1234567', '20GP', current_date - 20, null::date, 14, current_date - 6, 20, -6, 6, 45000::numeric, 'INR', 'late', 1 $$;
create function public._rks_do_block_reason(p uuid) returns text language sql stable as $$ select coalesce(current_setting('t.block', true), '') $$;
\ir live-3802.sql
\ir live-notify.sql
\ir live-own-work.sql
create trigger portal_hbl_draft_sent after insert or update of status on public.ff_hbl_draft_reviews for each row execute function public.tg_portal_hbl_draft_sent();
create trigger guard before insert or update on public.ff_doc_files for each row execute function public.tg_ff_doc_portal_guard();
create trigger ev after update on public.ff_shipments for each row execute function public.tg_portal_ff_events();
-- shown with the old button before the rules: a DO that is not paid, a HBL whose draft waits, a HBL without a draft, and a DO of a booking that changes hands later
insert into ff_shipments (id, tenant_id, ref, booking_party_id) values (u(390), u(100), 'BEFORE1', u(209)), (u(391), u(100), 'BEFORE2', u(209)), (u(392), u(100), 'BEFORE3', u(209));
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (u(590), u(100), u(390), 'DO', 1, true), (u(591), u(100), u(390), 'HBL', 1, true), (u(592), u(100), u(391), 'HBL', 1, true), (u(593), u(100), u(391), 'DO', 1, true), (u(594), u(100), u(392), 'DO', 1, true), (u(595), u(100), u(390), 'CAN', 1, true), (u(596), u(100), u(390), 'HBL_DRAFT', 1, false);
insert into ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version) values (u(100), u(390), u(596), 1);
select set_config('t.block', 'Payment is still pending on TI9.', false);
\ir ../../supabase/migrations/3802_portal_rules_customer_side.sql
select set_config('t.block', '', false);
select ok('18, 16: old files that do not pass the checks are taken back, the others stay', (select array_agg(id order by id) from ff_doc_files where id between u(590) and u(595) and visible_to_portal) = array[u(592), u(595)] and (select count(*) = 4 from portal_docs_taken_back));
update ff_doc_files set visible_to_portal = true where id = u(593); select ok('one that is sent again leaves the list', not exists (select 1 from portal_docs_taken_back where doc_file_id = u(593)));
update ff_doc_files set visible_to_portal = false where id = u(593); update ff_shipments set booking_party_id = u(208) where id = u(392);
\ir ../../supabase/proofs/3802_proof.sql

insert into profiles (id, name) values (u(13), 'Cust Viewer');
insert into portal_accounts (user_id, tenant_id, party_id, portal_role, is_test) values (u(13), u(100), u(200), 'Viewer', true);
select ok('a test login does not start the portal', (select portal_since is null from tenants));
insert into ff_shipments (id, tenant_id, ref, booking_party_id, created_at, lc_closed) values (u(310), u(100), 'OLDCLOSED', u(200), now() - interval '90 days', true), (u(311), u(100), 'OLDOPEN', u(200), now() - interval '90 days', false),
  (u(312), u(100), 'NEWCLOSED', u(200), now(), true), (u(317), u(100), 'CLOSEDBYUS', u(200), now() - interval '90 days', false), (u(313), u(100), 'THEIRS', u(201), now(), false);
insert into ff_shipments (id, tenant_id, ref, booking_party_id, on_hold, hold_reason) values (u(314), u(100), 'REUSE', u(200), true, 'Number free to reuse: wrong'), (u(315), u(100), 'HELD', u(200), true, 'Payment pending: owes us since May (until 05 Jan 2027)'),
  (u(316), u(100), 'HELD2', u(200), true, 'Other: bad payer');
insert into profiles (id, name) values (u(14), 'First real'); insert into portal_accounts (user_id, tenant_id, party_id, portal_role) values (u(14), u(100), u(200), 'Accounts');
select ok('9: the first real login starts it', (select portal_since is not null from tenants));
update portal_accounts set created_at = now() - interval '5 days' where user_id not in (u(13), u(14)); update portal_accounts set is_test = true where user_id = u(14);
select ok('9: a login marked as a test afterwards does not count', (select portal_since = ((now() - interval '5 days') at time zone 'Asia/Kolkata')::date from tenants)); update portal_accounts set is_test = false where user_id = u(14);
insert into profiles (id, name) values (u(15), 'Second real'); insert into portal_accounts (user_id, tenant_id, party_id, portal_role) values (u(15), u(100), u(200), 'Accounts'); delete from portal_accounts where user_id = u(15);
update ff_shipments set closed_at = now() where id = u(317);
select who(13);
select ok('9: one closed with Close booking counts as closed', not exists (select 1 from rks_portal_shipments() where ref = 'CLOSEDBYUS') and (rks_portal_shipment('CLOSEDBYUS') ->> 'lc_closed')::boolean);
select ok('12: the list gives the reason too', (select hold_line = 'Payment is pending' from rks_portal_shipments() where ref = 'HELD'));
select ok('21: nor through the older statement call', not exists (select 1 from account_statement(u(200))));
select ok('9: new and open shipments are listed', (select array_agg(ref order by ref) @> array['NEWCLOSED', 'OLDOPEN'] and not 'OLDCLOSED' = any (array_agg(ref)) from rks_portal_shipments()));
select ok('9: an old closed one opens by its number', rks_portal_shipment('OLDCLOSED') ->> 'ref' = 'OLDCLOSED');
select ok('8: another customer''s does not', rks_portal_shipment('THEIRS') is null and not exists (select 1 from rks_portal_shipments() where ref = 'THEIRS'));
select ok('a number kept for reuse is not listed', not exists (select 1 from rks_portal_shipments() where ref = 'REUSE'));
select ok('12: the reason shows in our words, the note does not', rks_portal_shipment('HELD') ->> 'hold_line' = 'Payment is pending' and rks_portal_shipment('HELD')::text not like '%May%');
select ok('12: a typed reason stays with us', rks_portal_shipment('HELD2') ->> 'hold_line' is null and rks_portal_shipment('HELD2')::text not like '%payer%');
select ok('10: free days without the amount', (select over_days = 6 and amount is null from rks_portal_detention()));
select ok('21: no statement', rks_portal_statement(null, null) is null);
-- files
set session_replication_role = replica; -- sent before rule 30, without a draft
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal, storage_path) values (u(520), u(100), u(310), 'HBL', 1, true, 'p/old.pdf'), (u(521), u(100), u(313), 'HBL', 1, true, 'p/theirs.pdf'), (u(522), u(100), u(311), 'HBL', 1, false, 'p/hidden.pdf');
set session_replication_role = origin;
select ok('9: its document opens', (select storage_path = 'p/old.pdf' from rks_portal_document_file(u(520))));
select ok('8, 17: another customer''s, or one not sent, does not', not exists (select 1 from rks_portal_document_file(u(521))) and not exists (select 1 from rks_portal_document_file(u(522))));
select who(4); select ok('staff do not use the portal call', not exists (select 1 from rks_portal_document_file(u(520))));
-- 17, 18: DO
select who(1); delete from notifications; insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version) values (u(530), u(100), u(311), 'DO', 1), (u(531), u(100), u(311), 'CAN', 1);
update ff_shipments set arrival_notice_sent = true where id = u(311);
select ok('17: nothing is told before it is sent', not exists (select 1 from notifications));
do $$ begin perform set_ff_doc_portal(u(531), true); perform set_ff_doc_portal(u(531), true); end $$;
select ok('17: told once when it is sent', (select count(*) = 4 and bool_and(type = 'arrival_notice') from notifications)); -- its four logins
select set_config('t.block', 'Payment is still pending on TI9.', false);
select refused('18: no DO while an invoice is unpaid', format('select set_ff_doc_portal(%L, true)', u(530)), 'pending on TI9');
select refused('18: nor when the file arrives already shared', format('insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (%L, %L, %L, %L, 2, true)', u(532), u(100), u(311), 'DO'), 'pending on TI9');
update ff_shipments set do_issued = true where id = u(311); insert into ff_lifecycle_ticks (ff_shipment_id, step_id, note) values (u(311), u(912), 'given to CHA');
select refused('18: a plain tick is not a release', format('select set_ff_doc_portal(%L, true)', u(530)), 'pending on TI9');
select who(13); select ok('17: no "DO ready" before it is sent', (select not do_issued from rks_portal_shipments() where ref = 'OLDOPEN')); select who(1);
update ff_lifecycle_ticks set note = 'Released without full payment: MD said yes'; do $$ begin perform set_ff_doc_portal(u(530), true); end $$;
select ok('18: once an Admin has released it, it can go', (select visible_to_portal from ff_doc_files where id = u(530)) and exists (select 1 from notifications where type = 'do_ready'));
update ff_doc_files set visible_to_portal = false where id = u(530); delete from ff_lifecycle_ticks; select set_config('t.block', '', false);
insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, type) values (u(460), u(100), 'DN60', u(311), u(200), 50, 'Debit Note', 'AR');
select refused('18: an unpaid debit note holds it too', format('select set_ff_doc_portal(%L, true)', u(530)), 'debit note DN60'); update invoices set deleted_at = now() where id = u(460);
do $$ begin perform set_ff_doc_portal(u(530), true); end $$; select ok('18: or once all is paid', (select visible_to_portal from ff_doc_files where id = u(530)));
-- 19: the invoice as a file (freight is the stand-in's word for a number without an L)
insert into ff_shipments (id, tenant_id, ref, booking_party_id, lc_stage) values (u(318), u(100), 'PAPER', u(200), 'Docs pending (MBL check)');
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, storage_path) values (u(560), u(100), u(318), 'CUST_FREIGHT_INV', 1, 'p/f.pdf'), (u(561), u(100), u(318), 'CUST_LOCAL_INV', 1, 'p/l.pdf');
select refused('19: no invoice, no file', format('select set_ff_doc_portal(%L, true)', u(560)), 'no approved freight invoice');
insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, locked_at, published_to_portal) values (u(461), u(100), 'PF61', u(318), u(200), 100, 'Proforma', null, false);
select refused('19: not approved yet', format('select set_ff_doc_portal(%L, true)', u(560)), 'freight invoice on this booking is not approved yet');
select refused('19: nor under another name', format('update ff_doc_files set slot = %L, visible_to_portal = true where id = %L', 'CUST_FREIGHT_INV', u(561)), 'not approved yet');
insert into approved values (u(461), 100); do $$ begin perform set_ff_doc_portal(u(560), true); end $$;
select refused('19: approved freight says nothing about local', format('select set_ff_doc_portal(%L, true)', u(561)), 'no approved local invoice');
select who(11); select ok('19: approved, so it is there', (select count(*) = 1 from rks_portal_documents() where id = u(560)) and exists (select 1 from rks_portal_document_file(u(560))) and jsonb_array_length(rks_portal_shipment('PAPER') -> 'documents') = 1);
delete from approved where id = u(461); select ok('19: changed since: gone from the list, the booking and the download', not exists (select 1 from rks_portal_documents() where id = u(560)) and not exists (select 1 from rks_portal_document_file(u(560))) and jsonb_array_length(rks_portal_shipment('PAPER') -> 'documents') = 0);
select ok('our step name stays with us', (select lc_stage = 'Booked' from rks_portal_shipments() where ref = 'PAPER') and rks_portal_shipment('PAPER') ->> 'lc_stage' = 'Booked');
select ok('the five words read as the pages read our steps', (select array_agg(_portal_stage(s) order by n) from unnest(array['Vessel sailed', 'Flight departed', 'Arrived at POD', 'Gate in at CFS', 'Docs pending (MBL check)', 'DO delivered', 'Not started', null]) with ordinality x(s, n)) = array['Sailed', 'Sailed', 'Arrived', 'Gated in', 'Booked', 'Delivered', 'Booked', null]);
select who(1); update invoices set deleted_at = now() where id = u(461); delete from ff_doc_files where id in (u(560), u(561));
-- 15, 16: HBL draft
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (u(540), u(100), u(311), 'HBL_DRAFT', 1, true);
insert into ff_hbl_draft_reviews (id, tenant_id, ff_shipment_id, doc_file_id, version) values (u(640), u(100), u(311), u(540), 1);
update ff_doc_files set deleted_at = now() where id = u(522);
select who(21); select refused('8: not another customer', format('select rks_portal_decide_hbl_draft(%L, true)', u(640)), 'not found');
select who(13); select ok('15: a view-only login is offered it', (select can_answer and not can_correct from rks_portal_hbl_drafts() where id = u(640)));
do $$ begin perform rks_portal_decide_hbl_draft(u(640), true); end $$;
select ok('15: and can approve', (select status = 'Approved' and can_correct and not can_answer from rks_portal_hbl_drafts() where id = u(640)));
select who(3); do $$ begin perform approve_ff_doc_file(u(540), true); end $$;
select who(12); select refused('approving twice', format('select rks_portal_decide_hbl_draft(%L, true)', u(640)), 'already been answered');
do $$ begin perform rks_portal_decide_hbl_draft(u(640), false, 'Weight is wrong'); end $$;
select ok('16: a correction takes both approvals back', (select status = 'Correction' and correction = 'Weight is wrong' from ff_hbl_draft_reviews where id = u(640)) and (select approved_at is null from ff_doc_files where id = u(540)));
select refused('a correction is answered once', format('select rks_portal_decide_hbl_draft(%L, false, %L)', u(640), 'again'), 'already been answered');
select who(3); select refused('16: the same draft cannot be ticked again', format('select rks_hbl_draft_mail_tick(%L, true)', u(540)), 'corrected draft first');
select refused('16: nor sent again', format('select rks_send_hbl_draft_to_portal(%L)', u(540)), 'corrected draft first');
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (u(541), u(100), u(311), 'HBL_DRAFT', 2, true); do $$ begin perform rks_hbl_draft_mail_tick(u(541), true); end $$;
select who(12); select ok('16: also after a mail tick', (select count(*) = 1 from rks_portal_hbl_drafts() where can_correct and booking_ref = 'OLDOPEN'));
update ff_shipments set house_doc_version = 1 where id = u(311);
select ok('16: not once the HBL is issued', not exists (select 1 from rks_portal_hbl_drafts() where can_correct and booking_ref = 'OLDOPEN'));
select refused('16: refused by the database too', format('select rks_portal_decide_hbl_draft(%L, false, %L)', (select id from ff_hbl_draft_reviews where doc_file_id = u(541) and status = 'Approved'), 'late'), 'already issued');
-- 19: the Tax Invoice needs its own press
select who(1); select set_config('app.payment_report', '1', false);
insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, locked_at, pdf_path) values (u(450), u(100), 'PF50', u(311), u(200), 100, 'Proforma', null, 'x/pf.pdf'), (u(451), u(100), 'PF51', u(311), u(200), 100, 'Proforma', null, null);
insert into approved values (u(450), 100), (u(451), 100); update invoices set published_to_portal = false where id = u(451);
update invoices set doc_kind = 'Tax Invoice', locked_at = now(), proforma_no = invoice_no, invoice_no = 'TI' || right(invoice_no, 2) where id in (u(450), u(451));
delete from told; update invoices set paid_at = now() where id in (u(450), u(451));
select ok('19: "payment received" still reaches them, by the number they know', (select count(*) > 0 and bool_and(event = 'invoice.paid' and subject like '%PF50') from told));
select who(11); select ok('19: the customer still sees the paid proforma, not the Tax Invoice', (select invoice_no = 'PF50' and doc_kind = 'Proforma' and paid_at is not null and not has_pdf from rks_portal_invoices() where id = u(450)) and (select pdf_path is null from portal_invoice_file(u(450))));
select ok('19: nor through the older list and the file call', (select invoice_no = 'PF50' and doc_kind = 'Proforma' and not has_pdf and not has_receipt from portal_my_invoices() where id = u(450)) and (select label = 'PF50' and receipt_path is null from portal_invoice_file(u(450))));
select refused('19: nor in the answer to a payment report', format('select rks_portal_report_payment(%L, current_date, 1, %L)', u(450), 'UTRKEPT12345'), 'PF50 is already paid');
select ok('5: only logins that see invoices hear of a payment', (select bool_and(a.portal_role in ('Admin', 'Accounts')) from told t join portal_accounts a on a.user_id = t.usr) and exists (select 1 from portal_accounts where party_id = u(200) and portal_role = 'Viewer'));
select ok('19: one never sent stays unseen', not exists (select 1 from rks_portal_invoices() where id = u(451)));
select who(1); update invoices set published_to_portal = true where id = u(450);
select who(11); select ok('19: after the press it is the Tax Invoice', (select invoice_no = 'TI50' and doc_kind = 'Tax Invoice' and has_pdf from rks_portal_invoices() where id = u(450)) and not exists (select 1 from portal_proforma_kept where invoice_id = u(450)));
select who(1); insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, locked_at) values (u(452), u(100), 'PF52', u(311), u(200), 100, 'Proforma', null); insert into approved values (u(452), 100);
update invoices set doc_kind = 'Tax Invoice', locked_at = now() where id = u(452); select set_config('app.payment_report', '', false);
\ir sheet-db.sql
\ir staff-db.sql
delete from told;
\ir ../../supabase/migrations/3802_undo.sql
select ok('the undo tells no customer anything', not exists (select 1 from told));
select ok('the old files show again, but not one that was sent since or whose booking went to another customer', (select array_agg(id order by id) from ff_doc_files where id between u(590) and u(595) and visible_to_portal) = array[u(590), u(591), u(592), u(595)] and to_regclass('public.portal_docs_taken_back') is null);
select ok('3802 undone', to_regclass('public.portal_proforma_kept') is null and (select published_to_portal from invoices where id = u(452)) and not exists (select 1 from _functions_before where migration = 3802) and not exists (select 1 from pg_trigger where tgname in ('portal_since', 'zz_portal_doc_sent')));
select who(3);
