-- SQL 3810 to 3812 and 3830 at Kinetic, run by kl-shared-db.sh. docs/KINETIC_PORTAL_RULES.md and docs/RKS_PORTAL_RULES.md give the rule numbers.
create function public.who(n int, t int default 100) returns void language sql as $$ select set_config('t.uid', public.u(n)::text, false), set_config('t.ten', public.u(t)::text, false) $$;
create function public.ok(what text, yes boolean) returns void language plpgsql as $$ begin if yes is not true then raise exception 'FAIL %', what; end if; raise notice 'PASS %', what; end $$;
create function public.refused(what text, q text, like_ text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then
    if sqlerrm not ilike '%' || like_ || '%' then raise exception 'FAIL % gave: %', what, sqlerrm; end if; raise notice 'PASS % (%)', what, sqlerrm; return; end;
  raise exception 'FAIL % was allowed', what; end $$;

-- ---------- RKS: something in every list
insert into invoices (id, tenant_id, invoice_no, ff_shipment_id, party_id, grand_total, doc_kind, locked_at) values (u(407), u(100), 'PF7', u(300), u(200), 100, 'Proforma', null); insert into approved values (u(407), 100);
insert into ff_shipments (id, tenant_id, ref, booking_party_id, booking_type, on_hold, hold_reason, lc_closed, created_at) values (u(320), u(100), 'R-HOLD', u(200), 'Import', true, 'Payment pending: x', false, now()), (u(321), u(100), 'R-OLD', u(200), 'Import', false, null, true, now() - interval '90 days');
update ff_shipments set booking_type = 'Import', pod_eta = date '2026-12-20' where id = u(300);
set session_replication_role = replica; -- sent before rule 30, without a draft
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal, storage_path, file_name, uploaded_at) values (u(510), u(100), u(300), 'HBL', 2, true, 'a/b.pdf', 'b.pdf', now()), (u(511), u(100), u(300), 'HBL_DRAFT', 2, true, 'a/d.pdf', 'd.pdf', now());
set session_replication_role = origin;
insert into ff_hbl_draft_reviews (id, tenant_id, ff_shipment_id, doc_file_id, version) values (u(610), u(100), u(300), u(511), 2);
update tenants set portal_since = current_date - 1 where id = u(100);
create function public.rks_answers() returns text language plpgsql as $$ declare n int; r text; out text := ''; q text; begin
  foreach n in array array[11, 12, 21, 1, 3] loop perform public.who(n);
    foreach q in array array['shipments', 'documents', 'hbl_drafts', 'invoices', 'payable', 'detention'] loop
      execute format('select coalesce(string_agg((to_jsonb(x) - ''kind'' - ''status_text'')::text, chr(10)), ''-'') from (select * from public.rks_portal_%s()) x', q) into r; out := out || chr(10) || n || ' ' || q || chr(10) || r; end loop;
    out := out || chr(10) || coalesce((public.rks_portal_home() - 'portal_rules')::text, '-') || coalesce(public.rks_portal_sheet()::text, '-') || coalesce(public.rks_portal_bank()::text, '-') || coalesce(public.rks_portal_statement(null, null)::text, '-')
      || (select string_agg(coalesce(public.rks_portal_shipment(s.ref)::text, '-'), chr(10) order by s.ref) from public.ff_shipments s where s.tenant_id = public.u(100))
      || coalesce((select string_agg(x::text, ',') from public.ff_doc_files d, public.rks_portal_document_file(d.id) x), '-') || coalesce((select string_agg(x::text, ',') from public.ff_hbl_draft_reviews d, public.rks_portal_hbl_draft_file(d.id) x), '-')
      || coalesce((select string_agg(x::text, ',') from public.account_statement(public.u(200)) x), '-') || case when public.auth_role() = 'customer' then public.portal_profile()::text else '' end;
  end loop; return out; end $$;
create table public._before as select rks_answers() a, (select jsonb_object_agg(p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) || coalesce(array_to_string(array(select x::text from unnest(p.proacl) x order by 1), ','), '-')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname <> 'rks_answers') f;
select ok('there is something to compare', length(a) > 3000 and a like '%R-HOLD%' and a like '%HBL_DRAFT%' and a like '%d.pdf%' and a like '%PF7%' and a like '%DEMU1234567%') from _before;

-- ---------- Kinetic people and work
update tenants set portal_since = null where id = u(1100);
insert into memberships (tenant_id, user_id, role) values (u(1100), u(1001), 'admin'), (u(1100), u(1002), 'finance'), (u(1100), u(1003), 'kdocs'), (u(1100), u(1004), 'kfull'), (u(1100), u(1005), 'documentation');
insert into profiles (id, name, email, role) values (u(1001), 'K Admin', 'ka@example.com', 'admin'), (u(1002), 'K Finance', null, 'finance'), (u(1003), 'K Docs', null, 'kdocs'), (u(1004), 'K Ticked', null, 'kfull'), (u(1005), 'K Freight docs', null, 'documentation'),
  (u(1011), 'KC Admin', 'kc@example.com', 'customer'), (u(1012), 'KC Viewer', 'kv@example.com', 'customer'), (u(1021), 'Other KC', 'ko@example.com', 'customer'), (u(1031), 'Agent login', 'ag@example.com', 'agent');
insert into parties (id, tenant_id, display_name, kyc, credit_limit_amount, sales_person) values (u(1201), u(1100), 'K Customer', 'Full', 5000, 'Somebody'), (u(1202), u(1100), 'K Other', 'Full', null, null), (u(1203), u(1100), 'K No papers', 'None', null, null);
insert into agents (id, tenant_id, name) values (u(1301), u(1100), 'Agent Co');
insert into portal_accounts (user_id, tenant_id, party_id, portal_role) values (u(1011), u(1100), u(1201), 'Admin'), (u(1012), u(1100), u(1201), 'Viewer'), (u(1021), u(1100), u(1202), 'Admin');
insert into portal_accounts (user_id, tenant_id, agent_id, portal_role, kind) values (u(1031), u(1100), u(1301), 'Admin', 'agent');
insert into company_email_settings values (u(1100), 'Kinetic', 'Kinetic', 'https://kinetic.example', null, null);
insert into company_settings values (u(1100), 'Kinetic Demo Co', 'K Bank', '000333', 'DEMO0003');
insert into bookings (id, tenant_id, booking_ref, booking_party_id) values (u(1500), u(1100), 'NV1', u(1201)::text), (u(1501), u(1100), 'NV2', u(1202)::text);
insert into bls values (u(1550));
insert into ff_shipments (id, tenant_id, ref, booking_party_id, booking_type, port_of_loading, destination, created_at, on_hold, hold_reason, do_issued) values (u(1300), u(1100), 'KF1', u(1201), 'Import', 'demoport', 'Nhava Sheva', now(), true, 'Payment pending: late since June', true),
  (u(1302), u(1100), 'KF-THEIRS', u(1202), 'Import', null, null, now(), false, null, false);
insert into ff_shipments (id, tenant_id, ref, booking_party_id, created_at, lc_closed) values (u(1301), u(1100), 'KF-OLD', u(1201), now() - interval '90 days', true);
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, storage_path, file_name) values (u(1510), u(1100), u(1300), 'HBL_DRAFT', 1, 'k/1.pdf', '1.pdf'), (u(1511), u(1100), u(1300), 'CAN', 1, 'k/2.pdf', '2.pdf'), (u(1512), u(1100), u(1300), 'DO', 1, 'k/3.pdf', '3.pdf');
insert into invoices (id, tenant_id, invoice_no, booking_id, party_id, grand_total, doc_kind, locked_at) values (u(1410), u(1100), 'NVT1', u(1500), u(1201), 1000, 'Tax Invoice', now()), (u(1411), u(1100), 'NVBILLEDELSE', u(1500), u(1202), 700, 'Tax Invoice', now()),
  (u(1412), u(1100), 'NVCN1', u(1500), u(1201), 100, 'Credit Note', now()), (u(1413), u(1100), 'NVPF1', u(1500), u(1201), 500, 'Proforma', null);
insert into invoices (id, tenant_id, invoice_no, booking_id, party_id, grand_total, published_to_portal) values (u(1414), u(1100), 'NVHELD', u(1500), u(1201), 900, false);
insert into approved values (u(1413), 500);

\i :mig/3810_portal_rules_switch.sql
\i :mig/../proofs/3810_proof.sql
\i :mig/3811_portal_rules_customer_side.sql
\i :mig/../proofs/3811_proof.sql
\i :mig/3812_portal_rules_staff_side.sql
\i :mig/../proofs/3812_proof.sql
select ok('RKS: every answer is the same after 3812', rks_answers() = a) from _before;
select who(11); select ok('RKS: two more columns, and the rules read as on', (select bool_and(kind = 'ff' and status_text is null) from rks_portal_shipments()) and (rks_portal_home() ->> 'portal_rules')::boolean and not rks_portal_shipment('DEMO1') ? 'kind');

-- ---------- before 3830 Kinetic is as it was
select who(1011, 1100);
select ok('off: Kinetic is told so', not (rks_portal_home() ->> 'portal_rules')::boolean and rks_portal_shipment('KF1') ->> 'hold_line' is null and not rks_portal_shipment('KF1') ? 'kind' and (rks_portal_shipment('KF1') ->> 'do_issued')::boolean);
select ok('off: the older closed one is still listed, as before', (select count(*) = 2 from rks_portal_shipments()));
select ok('off: detention as before', (select amount = 45000 and currency = 'INR' from rks_portal_detention()));
select ok('off: the profile as before', portal_profile() -> 'company' ->> 'creditLimit' = '5000');
select ok('off: an NVOCC invoice has no booking yet', (select booking_ref is null from rks_portal_invoices() where id = u(1410)));
select refused('off: no paper this way', format('select rks_portal_send_paper(%L, %L, %L, %L)', 'KF1', 'VGM', '[{"path":"a"}]', u(1801)), 'Portal logins only');
select who(1002, 1100); select ok('off: no portal PDF is asked for', not exists (select 1 from rks_portal_pdf_wanted(array[u(1410)])));
select who(1001, 1100); select refused('off: view as stays closed', format('select portal_view_as_start(%L)', (select id from portal_accounts where user_id = u(1011))), 'Only an Admin');
begin; select who(1001, 1100); do $$ begin perform rks_send_hbl_draft_to_portal(u(1510)); end $$; select ok('off: the draft mail as before', exists (select 1 from notification_outbox where event_type = 'hbl_draft_sent')); rollback;
insert into portal_accounts (user_id, tenant_id, party_id, portal_role) values (u(1090), u(1100), u(1203), 'Viewer'); delete from portal_accounts where user_id = u(1090); select ok('off: no KYC stop yet', true);
create table public._stubs as select pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc like '%-- stub 3810%';
select ok('nine stubs', (select count(*) = 9 from _stubs));

\i :here/kl-shared-fill.sql
-- Kinetic freight files shown with the old button: a HBL whose draft waits, and one without a draft
insert into ff_shipments (id, tenant_id, ref, booking_party_id) values (u(1390), u(1100), 'KBEFORE', u(1209)), (u(1391), u(1100), 'KBEFORE2', u(1209));
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (u(1590), u(1100), u(1390), 'HBL', 1, true), (u(1591), u(1100), u(1391), 'HBL', 1, true), (u(1592), u(1100), u(1390), 'HBL_DRAFT', 1, false);
insert into ff_hbl_draft_reviews (tenant_id, ff_shipment_id, doc_file_id, version) values (u(1100), u(1390), u(1592), 1);
\i :mig/3830_portal_rules_on.sql
select ok('16: the one that waits is taken back by 3830, the other stays', (select not visible_to_portal from ff_doc_files where id = u(1590)) and (select visible_to_portal from ff_doc_files where id = u(1591)));
\i :mig/../proofs/3830_proof.sql
select ok('RKS: every answer is the same after 3830', rks_answers() = a) from _before;
select who(1, 1200); select ok('Fedrex: off', not _portal_rules_on(u(1200)));

-- ---------- one list, both trades
select who(1011, 1100);
select ok('8, 9: freight and NVOCC, newest first, no older closed one', (select array_agg(ref || ':' || kind || ':' || coalesce(status_text, '-')) = array['KF1:ff:-', 'NV1:nvocc:Sailed'] from rks_portal_shipments()));
select ok('9: the older closed one opens by its number', rks_portal_shipment('KF-OLD') ->> 'ref' = 'KF-OLD');
select ok('8: not another customer''s, in either trade', rks_portal_shipment('KF-THEIRS') is null and rks_portal_shipment('NV2') is null);
select ok('the detail says its trade, and whether a DO can be asked for', rks_portal_shipment('KF1') ->> 'kind' = 'ff' and (rks_portal_shipment('KF1') ->> 'can_request_do')::boolean and rks_portal_shipment('NV1') ->> 'kind' = 'nvocc');
select ok('12: on hold in our words only', rks_portal_shipment('KF1') ->> 'hold_line' = 'Payment is pending' and rks_portal_shipment('KF1')::text not like '%June%' and (select hold_line = 'Payment is pending' from rks_portal_shipments() where ref = 'KF1'));
select ok('17: no "DO ready" before it is sent', not (rks_portal_shipment('KF1') ->> 'do_issued')::boolean);
select ok('10: free days in both trades, no amount and no currency', (select count(*) = 2 and bool_and(amount is null and currency is null) from rks_portal_detention()));
select ok('29: one customer sheet', (select array_agg(e ->> 'ref' order by e ->> 'ref') = array['KF1', 'NV1'] from jsonb_array_elements(rks_portal_sheet()) e));
select ok('the home counts both', (rks_portal_home() ->> 'active')::int = 2 and (rks_portal_home() ->> 'waiting')::int = 1 and (rks_portal_home() ->> 'arriving_week')::int = 1);
select ok('21: no statement, nor the older call', rks_portal_statement(null, null) is null and not exists (select 1 from account_statement(u(1201))));
select ok('no credit limit and no sales person', portal_profile() -> 'company' ->> 'creditLimit' is null and portal_profile() -> 'company' ->> 'salesContact' is null);
select who(1021, 1100); select ok('8: the other customer sees only theirs', (select array_agg(ref) = array['KF-THEIRS'] from rks_portal_shipments()));
select who(1031, 1100); select ok('an agent login gets nothing here', not exists (select 1 from rks_portal_shipments()) and rks_portal_shipment('NV1') is null and not exists (select 1 from rks_portal_invoices()));
select who(1001, 1100); select ok('nor do staff', not exists (select 1 from rks_portal_shipments()) and rks_portal_sheet() = '[]');

-- ---------- documents
select who(1001, 1100); delete from notifications; delete from notification_outbox; do $$ begin perform rks_send_hbl_draft_to_portal(u(1510)); end $$;
create trigger t_doc_ev after update on ff_shipments for each row execute function tg_portal_ff_events();
select ok('no RKS mail for a Kinetic shipment', not exists (select 1 from notification_outbox));
select refused('our approval waits for the customer', format('select approve_ff_doc_file(%L, true)', u(1510)), 'has not approved');
update ff_shipments set arrival_notice_sent = true where id = u(1300); select ok('17: nothing is told before it is sent', not exists (select 1 from notifications where type = 'arrival_notice'));
do $$ begin perform set_ff_doc_portal(u(1511), true); end $$; select ok('17: told when it is sent', (select count(*) = 2 from notifications where type = 'arrival_notice'));
select set_config('t.block', 'Payment is still pending on NVT1.', false); select refused('18: no DO while an invoice is unpaid', format('select set_ff_doc_portal(%L, true)', u(1512)), 'pending on NVT1'); select set_config('t.block', '', false);
insert into kl_portal_docs (id, tenant_id, booking_id, bl_id, slot, version, file_name, storage_path, status) values (u(1700), u(1100), u(1500), null, 'HBL', 1, 'hbl.pdf', 'k/hbl.pdf', null), (u(1701), u(1100), u(1500), u(1550), 'HBL_DRAFT', 1, 'draft.pdf', 'k/draft.pdf', 'Waiting');
select who(1012, 1100);
select ok('17: documents of both trades', (select array_agg(booking_ref || ':' || slot order by 1) = array['KF1:CAN', 'KF1:HBL_DRAFT', 'NV1:HBL'] from rks_portal_documents()) or (select array_agg(booking_ref || ':' || slot) @> array['KF1:CAN', 'NV1:HBL'] from rks_portal_documents()));
select ok('an NVOCC document and a draft open', (select storage_path = 'k/hbl.pdf' from rks_portal_document_file(u(1700))) and (select storage_path = 'k/draft.pdf' from rks_portal_hbl_draft_file(u(1701))));
select ok('15: drafts of both trades, a view-only login may answer', (select count(*) = 2 and bool_and(can_answer) from rks_portal_hbl_drafts()));
do $$ begin perform rks_portal_decide_hbl_draft(u(1701), true); perform rks_portal_decide_hbl_draft((select id from ff_hbl_draft_reviews where doc_file_id = u(1510)), true); end $$;
select ok('15: each answer lands in its own trade', (select status = 'Approved' from kl_portal_docs where id = u(1701)) and (select status = 'Approved' and decided_via = 'Portal' from ff_hbl_draft_reviews where doc_file_id = u(1510)));
select ok('25: the answer is noted', exists (select 1 from portal_activity where tenant_id = u(1100) and action = 'Approved BL draft'));
select who(1001, 1100); do $$ begin perform approve_ff_doc_file(u(1510), true); end $$;
select who(1012, 1100); do $$ begin perform rks_portal_decide_hbl_draft((select id from ff_hbl_draft_reviews where doc_file_id = u(1510)), false, 'Weight is wrong'); end $$;
select ok('16: a correction takes both approvals back', (select approved_at is null from ff_doc_files where id = u(1510)) and (select status = 'Correction' from ff_hbl_draft_reviews where doc_file_id = u(1510)));
select who(1001, 1100); select refused('16: the same draft is not ticked again', format('select rks_hbl_draft_mail_tick(%L, true)', u(1510)), 'corrected draft first');
select who(1021, 1100); select ok('8: another customer opens none of it', not exists (select 1 from rks_portal_document_file(u(1700))) and not exists (select 1 from rks_portal_document_file(u(1511))) and not exists (select 1 from rks_portal_hbl_draft_file(u(1701))));
select who(11); select ok('nor does an RKS customer', not exists (select 1 from rks_portal_document_file(u(1700))) and rks_portal_shipment('NV1') is null);

-- ---------- money
select who(1012, 1100); select ok('a view-only login sees no invoice and no bank', not exists (select 1 from rks_portal_invoices()) and rks_portal_bank() is null and not exists (select 1 from rks_portal_payable()));
select who(1011, 1100);
select ok('19: sent invoices of this party only, with the booking', (select array_agg(invoice_no order by invoice_no) = array['NVCN1', 'NVPF1', 'NVT1'] and bool_and(booking_ref = 'NV1') from rks_portal_invoices()));
select ok('a credit note keeps its kind and is not to pay', (select doc_kind = 'Credit Note' from rks_portal_invoices() where id = u(1412)) and (select not payable from rks_portal_payable() where id = u(1412)));
select ok('the bank is Kinetic''s', rks_portal_bank() -> 'inr' ->> 'account' = '000333');
insert into invoice_receipts (invoice_id, received_on, amount) values (u(1410), current_date, 400); select ok('20: what is left after a part payment', (select balance = 600 and payable from rks_portal_payable() where id = u(1410)));
select who(1002, 1100); select set_config('t.path', (select path from rks_portal_pdf_wanted(array[u(1410)])), false); select ok('the PDF has its place under the booking', current_setting('t.path') like u(1500) || '/portal-invoices/' || u(1410) || '/%.pdf');
begin; set local role authenticated; insert into storage.objects values ('booking-documents', current_setting('t.path')); commit;
select ok('staff save and keep it', rks_portal_pdf_keep(u(1410), current_setting('t.path')));
select who(1011, 1100); select ok('the customer opens it', (select pdf_path = current_setting('t.path') from portal_invoice_file(u(1410))) and (select has_pdf from rks_portal_invoices() where id = u(1410)));
select ok('not one billed to somebody else', not exists (select 1 from portal_invoice_file(u(1411))));
begin; set local role authenticated; insert into storage.objects values ('portal-payment-proofs', u(1100) || '/payment-proofs/' || u(1410) || '/x.pdf'); commit;
delete from notifications; do $$ begin perform rks_portal_report_payments(format('[{"invoice":"%s","amount":100}]', u(1410))::jsonb, current_date, 'UTR7654321', u(1100) || '/payment-proofs/' || u(1410) || '/x.pdf'); end $$;
select ok('pay now: Finance and the Admin get a link to the booking, nothing is marked paid', (select array_agg(user_id order by user_id) = array[u(1001), u(1002)] and bool_and(link = '/nvocc/NV1?tab=invoicing') from notifications) and (select paid_at is null and reported_amount = 100 from invoices where id = u(1410)));
select ok('25: the payment is noted', exists (select 1 from portal_activity where tenant_id = u(1100) and action = 'Told us about a payment'));
select who(1001, 1100); update invoices set doc_kind = 'Tax Invoice', locked_at = now(), proforma_no = invoice_no, invoice_no = 'NVTX2' where id = u(1413);
select who(1011, 1100); select ok('19: the Tax Invoice waits for its own press', (select doc_kind = 'Proforma' and invoice_no = 'NVPF1' from rks_portal_invoices() where id = u(1413)));
select who(1001, 1100); update invoices set published_to_portal = true where id = u(1413); select who(1011, 1100); select ok('19: and shows after it', (select doc_kind = 'Tax Invoice' and invoice_no = 'NVTX2' from rks_portal_invoices() where id = u(1413)));

-- ---------- messages and papers
delete from notifications; do $$ begin perform portal_new_thread('NV1', 'Question', 'When does it sail?', '[]', u(1800)); perform portal_new_thread('KF1', 'Question', 'And this?', '[]', u(1802)); end $$;
select ok('a message goes on its own trade', (select booking_id = u(1500) and ff_shipment_id is null from portal_threads where id = u(1800)) and (select ff_shipment_id = u(1300) and booking_id is null from portal_threads where id = u(1802)));
select ok('23: Admins and the staff ticked for messages', (select array_agg(distinct user_id order by user_id) = array[u(1001), u(1004), u(1005)] from notifications));
delete from notifications; do $$ begin perform rks_portal_send_paper('NV1', 'VGM', '[{"path":"a"}]', u(1801)); end $$;
select ok('14: a paper waits to be checked, on its booking', (select status = 'Sent' and booking_id = u(1500) and ff_shipment_id is null from portal_doc_asks where thread_id = u(1801)));
select ok('22: papers reach both document desks', (select array_agg(distinct user_id order by user_id) = array[u(1001), u(1003), u(1004), u(1005)] from notifications));
select who(1012, 1100); select refused('a view-only login sends nothing', format('select rks_portal_send_paper(%L, %L, %L, %L)', 'NV1', 'VGM', '[{"path":"a"}]', u(1803)), 'cannot send requests');
delete from notifications; insert into portal_threads (id, tenant_id, agent_id, portal_kind, topic) values (u(1810), u(1100), u(1301), 'agent', 'Agent asks'); insert into portal_thread_messages (thread_id, tenant_id, from_portal, body, files) values (u(1810), u(1100), true, 'Hi', '[{"path":"a"}]');
select ok('an agent message still goes to Admins only', (select array_agg(user_id) = array[u(1001)] from notifications));

-- ---------- logins
select ok('1: a tick is not enough any more', not _portal_staff_can(u(1004), u(1100)) and _portal_staff_can(u(1001), u(1100)));
select refused('5: no login before KYC', format('insert into portal_accounts (user_id, tenant_id, party_id, kind) values (%L, %L, %L, %L)', u(1091), u(1100), u(1203), 'customer'), 'KYC is not complete');
insert into profiles (id, name) select u(n), 'x' from generate_series(1092, 1095) n; insert into portal_accounts (user_id, tenant_id, party_id) select u(n), u(1100), u(1201) from generate_series(1092, 1094) n;
select refused('3: five is the limit', format('insert into portal_accounts (user_id, tenant_id, party_id, kind) values (%L, %L, %L, %L)', u(1095), u(1100), u(1201), 'customer'), 'already has 5');
select who(1001, 1100); delete from notification_outbox; do $$ begin perform portal_staff_login_finish(u(1001), u(1100), u(1095), u(1202), 'New Person', 'n@example.com', 'Viewer', true); end $$;
select ok('4: no "Forgot password" mail, in neutral words', (select status = 'Skipped' and last_error = 'We give the password.' from notification_outbox where event_type = 'portal_invite'));
insert into approvals (id, status, tenant_id, entity_type, summary, requested_by_user) values (u(1900), 'Pending', u(1100), 'portal_account', 'Login for A', u(1011)), (u(1901), 'Pending', u(1100), 'portal_account', 'Login for B', u(1031)), (u(1902), 'Pending', u(1100), 'portal_do_request', 'DO', u(1011)), (u(1903), 'Pending', u(1100), 'something', 'Staff ask', u(1003));
insert into portal_login_requests (id, tenant_id, party_id, agent_id, requested_by, name, email, portal_role, approval_id) values (u(1910), u(1100), u(1201), null, u(1011), 'A', 'a@example.com', 'Viewer', u(1900)), (u(1911), u(1100), null, u(1301), u(1031), 'B', 'b@example.com', 'Viewer', u(1901));
update memberships set is_approver = true where user_id = u(1003);
select who(1003, 1100); select refused('2: only an Admin decides a customer login', format('select decide_login_request(%L, true)', u(1910)), 'Only an Admin');
delete from notifications; do $$ begin perform decide_login_request(u(1911), true); end $$; select ok('an agent login is decided as before', (select status = 'Approved' from portal_login_requests where id = u(1911)) and (select link = '/approvals' from notifications where user_id = u(1031)));
select who(1001, 1100); delete from notifications; do $$ begin perform decide_login_request(u(1910), true); end $$; update approvals set status = 'Approved' where id in (u(1902), u(1903));
select ok('a customer is never sent to our Approvals page', (select count(*) = 1 and bool_and(link = '/profile') from notifications where user_id = u(1011)) and (select link = '/approvals' from notifications where user_id = u(1003)));
-- 24, 25, 26
select who(1012, 1100); select portal_log('Opened shipment', 'NV1'); select ok('25: what is opened is noted', exists (select 1 from portal_activity where tenant_id = u(1100) and action = 'Opened shipment' and ref = 'NV1'));
select who(1001, 1100); select set_config('t.acc', (select id::text from portal_accounts where user_id = u(1011)), false); select ok('24: an Admin opens the view', portal_view_as_start(current_setting('t.acc')::uuid) = 'KC Admin');
create function public.as_seen(q text) returns text language plpgsql as $$ declare r text; begin
  perform set_config('request.headers', json_build_object('x-sd-view-as', current_setting('t.acc'))::text, false); execute q into r; return r; end $$;
begin; select ok('24: and sees both trades', as_seen('select string_agg(ref, '','' order by ref) from rks_portal_shipments()') = 'KF1,NV1'); rollback;
begin; select refused('24: no message', format('select as_seen(%L)', format('select portal_new_thread(%L, %L, %L, %L, %L)', 'NV1', 'Hello', 'Hi', '[]', u(1809))), 'read-only'); rollback;
begin; select refused('24: no BL answer', format('select as_seen(%L)', format('select rks_portal_decide_hbl_draft(%L, true)', u(1701))), 'read-only'); rollback;
begin; select refused('24: no paper', format('select as_seen(%L)', format('select rks_portal_send_paper(%L, %L, %L, %L)', 'NV1', 'VGM', '[{"path":"a"}]', u(1808))), 'read-only'); rollback;
select set_config('request.headers', '', false);
select who(1004, 1100); begin; select refused('24: staff cannot', format('select as_seen(%L)', 'select portal_kind()'), 'Only an Admin'); rollback; select set_config('request.headers', '', false);
select who(1001, 1100); select ok('26: one press closes all', portal_staff_logins_close(u(1201)) = 5); select who(1011, 1100); select ok('6: it stops at once', rks_portal_home() is null and not exists (select 1 from rks_portal_shipments()));

-- ---------- every undo, in reverse
\i :mig/3830_undo.sql
select ok('and it shows again after the undo', (select visible_to_portal from ff_doc_files where id = u(1590)) and not exists (select 1 from portal_docs_taken_back)); delete from _functions_before where migration between 3820 and 3824;
select ok('3830 undone', not _portal_rules_on(u(1100)) and _portal_rules_on(u(100)));
do $$ declare r record; begin for r in select d from _stubs loop execute r.d; end loop; end $$; drop function _t_kl_mine(); -- as 3821_undo and its like do
\i :mig/3812_undo.sql
\i :mig/3811_undo.sql
\i :mig/3810_undo.sql
select ok('RKS: every answer is the same after the undos', rks_answers() = a) from _before;
select ok('every function, and who may call it, is as it was', not exists (select 1 from _before b, jsonb_each_text(b.f) e left join pg_proc p on p.oid = to_regprocedure(e.key)
  where p.oid is null or md5(pg_get_functiondef(p.oid)) || coalesce(array_to_string(array(select x::text from unnest(p.proacl) x order by 1), ','), '-') <> e.value));
select ok('nothing is left behind', to_regclass('public.kl_portal_docs') is null and to_regprocedure('public._kl_portal_rows()') is null and to_regprocedure('public._portal_rules_on(uuid)') is null and not exists (select 1 from _functions_before where migration >= 3810)
  and not exists (select 1 from kl_settings where key = 'portal_rules') and not exists (select 1 from information_schema.columns where table_name = 'portal_doc_asks' and column_name = 'form'));
\echo kl-shared-db ok
