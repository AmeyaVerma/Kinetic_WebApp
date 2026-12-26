-- The RKS customer portal (SQL 3800 to 3804) on the real structure of the ERP, as the real roles, on a LOCAL copy. Run by tests/kinetic/kl-portal-db.sh, with only those five files and with all of ours. Made-up people; rolled back.
\set QUIET 1
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
begin;
create temp table t (k text primary key, id uuid);
grant all on t to public;
create function pg_temp.g(p text) returns uuid language sql as $$ select id from t where k = p $$;
create function pg_temp.pg() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true), set_config('request.headers', '', true), set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true); end $$;
create function pg_temp.me(p text) returns void language plpgsql as $$ begin perform pg_temp.pg();
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.g(p), 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
-- want: '' = must work, else part of the refusal
create function pg_temp.t(who text, what text, q text, want text default '') returns text language plpgsql as $$ declare e text; r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then e := sqlerrm; end;
  perform pg_temp.pg();
  if want = '' then return case when e is null then 'PASS ' else 'FAIL ' end || who || ': ' || what || coalesce(' [' || e || ']', ''); end if;
  return case when position(lower(want) in lower(e)) > 0 then 'PASS ' else 'FAIL ' end || who || ' refused: ' || what || ' [' || coalesce(e, 'NOT REFUSED -> ' || coalesce(r, '')) || ']'; end $$;
create function pg_temp.v(who text, what text, q text, want text) returns text language plpgsql as $$ declare r text; begin
  if who = 'pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then r := 'ERROR ' || sqlerrm; end;
  perform pg_temp.pg();
  return case when r is not distinct from want then 'PASS ' else 'FAIL ' end || who || ': ' || what || case when r is distinct from want then ' [' || coalesce(r, 'nothing') || ', wanted ' || coalesce(want, 'nothing') || ']' else '' end; end $$;
create function pg_temp.id(p text) returns uuid language sql as $$ insert into t values (p, gen_random_uuid()) returning id $$;
create function pg_temp.bells(p text, p_like text) returns text language sql as $$ select count(*)::text from notifications n where n.user_id = pg_temp.g(p) and n.title like p_like $$;
\set answer 'select rks_portal_decide_hbl_draft(%L, %L, %L)'

insert into t select 'R', id from tenants where company_kind = 'rks';
select pg_temp.id(x) from unnest(array['admin', 'docs', 'aadm', 'aview', 'aacc', 'badm', 'A', 'B', 's1', 's2', 'dr1', 'dr2', 'dr3', 'dr4', 'hbl', 'do', 'r1', 'r2', 'r3', 'r4', 'inv', 'pf']) x \g /dev/null
set session_replication_role = replica;
insert into auth.users (id, email) select id, k || '@example.test' from t where k in ('admin', 'docs', 'aadm', 'aview', 'aacc', 'badm');
insert into profiles (id, name, email, role, status, tenant_id, active_tenant_id) select id, 'Person ' || k, k || '@example.test', case k when 'admin' then 'admin' when 'docs' then 'documentation' else 'customer' end, 'Active', pg_temp.g('R'), case when k in ('admin', 'docs') then pg_temp.g('R') end from t where k in ('admin', 'docs', 'aadm', 'aview', 'aacc', 'badm');
insert into memberships (user_id, tenant_id, role) values (pg_temp.g('admin'), pg_temp.g('R'), 'admin'), (pg_temp.g('docs'), pg_temp.g('R'), 'documentation');
insert into data_use_acceptances (tenant_id, user_id, version) select pg_temp.g('R'), pg_temp.g(k), 'v1' from unnest(array['admin', 'docs']) k;
insert into rks_invoice_approval_rules (tenant_id, first_user, second_user, third_user) values (pg_temp.g('R'), pg_temp.g('admin'), pg_temp.g('docs'), pg_temp.g('aadm')) on conflict (tenant_id) do update set on_proforma = true;
insert into access_grants (tenant_id, user_id, key) select pg_temp.g('R'), pg_temp.g('docs'), k from unnest(array['rb.documents.view', 'rb.documents.use', 'rb.documents.upload.use', 'rb.documents.share_portal.use', 'rb.documents.approve_file.use']) k on conflict do nothing;
insert into parties (id, tenant_id, code, legal_name, display_name, status) values (pg_temp.g('A'), pg_temp.g('R'), 'TRA', 'Alpha Test Co', 'Alpha Test Co', 'Active'), (pg_temp.g('B'), pg_temp.g('R'), 'TRB', 'Beta Test Co', 'Beta Test Co', 'Active');
insert into portal_accounts (user_id, tenant_id, kind, party_id, portal_role) select pg_temp.g(k), pg_temp.g('R'), 'customer', pg_temp.g(p), r from (values ('aadm', 'A', 'Admin'), ('aview', 'A', 'Viewer'), ('aacc', 'A', 'Accounts'), ('badm', 'B', 'Admin')) x(k, p, r);
insert into ff_shipments (id, tenant_id, ref, booking_type, mode, booking_party_id, customer_id, customer_name, hbl_freight_terms, workflow_status, hbl_no) select pg_temp.g(k), pg_temp.g('R'), r, 'Import', 'Sea FCL', pg_temp.g('A'), pg_temp.g('A')::text, 'Alpha Test Co', 'Collect', 'Booked', r from (values ('s1', 'ZTR-1'), ('s2', 'ZTR-2')) x(k, r);
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, visible_to_portal) select pg_temp.g(k), pg_temp.g('R'), pg_temp.g(s), sl, v, 'upload', 'Uploaded', k || '.pdf', 'x/' || k || '.pdf', false
  from (values ('dr1', 's1', 'HBL_DRAFT', 1), ('dr2', 's1', 'HBL_DRAFT', 2), ('dr3', 's2', 'HBL_DRAFT', 1), ('dr4', 's2', 'HBL_DRAFT', 2), ('do', 's1', 'DO', 1)) x(k, s, sl, v);
insert into invoices (id, tenant_id, ff_shipment_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, invoice_no, made_in_erp, total_inr, grand_total, published_to_portal, locked_at) select pg_temp.g(k), pg_temp.g('R'), pg_temp.g('s1'), 'ZR', 'AR', dk, 'Sent', pg_temp.g('A'), 'x', 'INR', current_date - 5, 'ZR/' || k, true, 700, 700, pub, case when lk then now() end
  from (values ('inv', 'Tax Invoice', true, true), ('pf', 'Proforma', true, false)) x(k, dk, pub, lk);
set session_replication_role = origin;

\echo == RKS: no statement of account on the portal, for any role; staff as before
select pg_temp.v(w, 'statement, new call and old', format('select (select count(*) from account_statement(%L)) || coalesce(rks_portal_statement(current_date - 90, current_date)::text, ''none'')', pg_temp.g('A')), '0none') from unnest(array['aadm', 'aacc', 'aview', 'badm']) w;
select pg_temp.v('admin', 'staff read it', format('select count(*) from account_statement(%L)', pg_temp.g('A')), '2');
\echo == RKS: a proforma that nobody approved, or that changed since, is not theirs to see
select pg_temp.v('aadm', 'the list', $q$select string_agg(invoice_no, ' ') from rks_portal_invoices()$q$, 'ZR/inv');
\echo == RKS: the customer approves the HBL draft first
select pg_temp.t('docs', 'approves before the customer', format('select approve_ff_doc_file(%L, true)', pg_temp.g('dr1')), 'has not approved this HBL draft');
select pg_temp.t('docs', 'sends the draft', format('select rks_send_hbl_draft_to_portal(%L)', pg_temp.g('dr1'))); insert into t select 'rev', id from ff_hbl_draft_reviews where doc_file_id = pg_temp.g('dr1');
select pg_temp.v('badm', 'nothing for another customer', 'select count(*) from rks_portal_hbl_drafts()', '0');
select pg_temp.t('aview', 'any login approves', format(:'answer', pg_temp.g('rev'), true, null)); select pg_temp.t('docs', 'then we do', format('select approve_ff_doc_file(%L, true)', pg_temp.g('dr1')));
select pg_temp.t('aadm', 'asks for a correction', format(:'answer', pg_temp.g('rev'), false, 'Consignee name is wrong')); select pg_temp.v('pg', 'both approvals are gone', $q$select concat_ws('|', approved_at is null, (select status from ff_hbl_draft_reviews where id = pg_temp.g('rev'))) from ff_doc_files where id = pg_temp.g('dr1')$q$, 't|Correction');
\echo == RKS: after a correction the HBL waits for the corrected draft
set local session_replication_role = replica; insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path) values (pg_temp.g('hbl'), pg_temp.g('R'), pg_temp.g('s1'), 'HBL', 1, 'upload', 'Uploaded', 'hbl.pdf', 'x/hbl.pdf'); set local session_replication_role = origin;
select pg_temp.t('docs', 'sends the HBL', format('select set_ff_doc_portal(%L, true)', pg_temp.g('hbl')), 'asked for a correction');
select pg_temp.t('docs', 'sends the corrected draft', format('select rks_send_hbl_draft_to_portal(%L)', pg_temp.g('dr2'))); select pg_temp.t('docs', 'the HBL while it waits', format('select set_ff_doc_portal(%L, true)', pg_temp.g('hbl')), 'has not approved the HBL draft yet');
\echo == RKS: once the HBL is there the portal takes no answer, also not on a draft that waits; staff tick the mail
insert into t select 'rev2', id from ff_hbl_draft_reviews where doc_file_id = pg_temp.g('dr2');
select pg_temp.t('aadm', 'a late ' || w, format(:'answer', pg_temp.g('rev2'), y, 'late change'), 'already issued') from (values ('correction', false), ('yes', true)) x(w, y);
select pg_temp.v('aadm', 'no buttons, no waiting mark', $q$select concat_ws('|', (select can_answer or can_correct from rks_portal_hbl_drafts() where id = pg_temp.g('rev2')), (select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZTR-1'), rks_portal_shipment('ZTR-1') ->> 'hbl_draft_waiting')$q$, 'f|f|false');
select pg_temp.t('docs', 'confirmed on mail', format('select rks_hbl_draft_mail_tick(%L, true)', pg_temp.g('dr2')));
\echo == RKS: a HBL that is taken away or removed is gone, for list, file and draft
select pg_temp.t('docs', 'sends the HBL', format('select set_ff_doc_portal(%L, true)', pg_temp.g('hbl'))); select pg_temp.v('aadm', 'it is there', format('select (select count(*) from rks_portal_documents() where slot = ''HBL'') || (select count(*) from rks_portal_document_file(%L))::text', pg_temp.g('hbl')), '11');
select pg_temp.t('docs', 'the DO before payment', format('select set_ff_doc_portal(%L, true)', pg_temp.g('do')), 'after payment');
savepoint s; select pg_temp.t('admin', 'removes the HBL', format('select delete_ff_doc_file(%L, %L)', pg_temp.g('hbl'), 'cancelled')); select pg_temp.v('aadm', 'gone', format('select (select count(*) from rks_portal_documents() where slot = ''HBL'') || (select count(*) from rks_portal_document_file(%L))::text', pg_temp.g('hbl')), '00');
select pg_temp.t('admin', 'puts it back', format('select restore_ff_doc_file(%L)', pg_temp.g('hbl'))); select pg_temp.v('aadm', 'it needs its own press again', $q$select count(*) from rks_portal_documents() where slot = 'HBL'$q$, '0'); rollback to s;
select pg_temp.t('docs', 'sends draft 1 of the second booking', format('select rks_send_hbl_draft_to_portal(%L)', pg_temp.g('dr3')));
select pg_temp.v('aadm', 'the list and the booking say a draft waits', $q$select concat_ws('|', (select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZTR-2'), rks_portal_shipment('ZTR-2') ->> 'hbl_draft_waiting', (select can_answer from rks_portal_hbl_drafts() where booking_ref = 'ZTR-2'))$q$, 't|true|t');
savepoint s; select pg_temp.t('admin', 'removes that draft', format('select delete_ff_doc_file(%L, %L)', pg_temp.g('dr3'), 'cancelled'));
select pg_temp.v('aadm', 'no draft, no waiting mark, no file', $q$select concat_ws('|', (select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZTR-2'), rks_portal_shipment('ZTR-2') ->> 'hbl_draft_waiting', (select count(*) from rks_portal_hbl_drafts() where booking_ref = 'ZTR-2'), (select count(*) from ff_hbl_draft_reviews r, rks_portal_hbl_draft_file(r.id)))$q$, 'f|false|0|0'); rollback to s;
\echo == RKS: a booking number used again for another customer shows them nothing of the first
savepoint s; set local session_replication_role = replica; update ff_shipments set booking_party_id = pg_temp.g('B'), customer_id = pg_temp.g('B')::text where id in (pg_temp.g('s1'), pg_temp.g('s2')); set local session_replication_role = origin;
insert into ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by, approved_by_name) select pg_temp.g('R'), pg_temp.g(k), '{}', '{}', 'made up', pg_temp.g('admin'), 'Person admin' from unnest(array['s1', 's2']) k;
select pg_temp.v('badm', 'no draft, answered or not, no document, no invoice', $q$select concat_ws('|', (select count(*) from rks_portal_hbl_drafts()), (select bool_or(hbl_draft_waiting) from rks_portal_shipments()), (select count(*) from rks_portal_documents()), (select count(*) from rks_portal_invoices()))$q$, '0|f|0|0'); rollback to s;
\echo == RKS: the booking party is put right: the new customer sees nothing of the first, and nothing of it counts
savepoint s; select pg_temp.t('admin', 'changes the party', format('select request_booking_change(%L, %L, %L)', pg_temp.g('s2'), jsonb_build_object('booking_party_id', pg_temp.g('B')), 'typed wrong'));
select pg_temp.v('badm', 'no draft, no file, no waiting mark', $q$select concat_ws('|', (select count(*) from rks_portal_hbl_drafts()), (select count(*) from rks_portal_documents()), (select hbl_draft_waiting from rks_portal_shipments() where ref = 'ZTR-2'), (select count(*) from ff_hbl_draft_reviews r, rks_portal_hbl_draft_file(r.id)))$q$, '0|0|f|0');
select pg_temp.t('docs', 'approves the draft of the first', format('select approve_ff_doc_file(%L, true)', pg_temp.g('dr3')), 'has not approved this HBL draft'); select pg_temp.t('docs', 'sends it to the new one', format('select rks_send_hbl_draft_to_portal(%L)', pg_temp.g('dr3')));
select pg_temp.v('badm', 'who sees it, without a word of the first', $q$select concat_ws('|', count(*), max(status), max(correction)) from rks_portal_hbl_drafts()$q$, '1|Waiting'); rollback to s;
\echo == RKS: only an Admin releases the DO early, and only for what was there
savepoint s; set local session_replication_role = replica; update invoices set deleted_at = now() where ff_shipment_id = pg_temp.g('s1'); set local session_replication_role = origin;
create function pg_temp.tick(p uuid, p_note text) returns void language sql as $$ insert into ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, ticked_by, ticked_at) select pg_temp.g('R'), pg_temp.g('s1'), id, name, 'Import', current_date, p_note, p, now() - interval '1 hour' from lifecycle_steps where code = 'imp_do_release_cha' limit 1 $$;
set local session_replication_role = replica; select pg_temp.tick(pg_temp.g('docs'), 'Released without full payment: ok by phone') \g /dev/null
insert into invoices (id, tenant_id, ff_shipment_id, series, type, doc_kind, status, party_id, party_name, currency, invoice_date, invoice_no, made_in_erp, total_inr, grand_total, locked_at, created_at) values (pg_temp.id('late'), pg_temp.g('R'), pg_temp.g('s1'), 'ZR', 'AR', 'Tax Invoice', 'Sent', pg_temp.g('A'), 'x', 'INR', current_date, 'ZR/late', true, 9000, 9000, now(), now() - interval '2 hours');
set local session_replication_role = origin; select pg_temp.t('docs', 'the words of an Admin, ticked by somebody else', format('select set_ff_doc_portal(%L, true)', pg_temp.g('do')), 'pending');
set local session_replication_role = replica; update ff_lifecycle_ticks set ticked_by = pg_temp.g('admin') where ff_shipment_id = pg_temp.g('s1'); set local session_replication_role = origin; savepoint s2; select pg_temp.t('docs', 'an Admin did it', format('select set_ff_doc_portal(%L, true)', pg_temp.g('do'))); rollback to s2;
set local session_replication_role = replica; update invoices set created_at = now() where id = pg_temp.g('late'); set local session_replication_role = origin; select pg_temp.t('docs', 'an invoice made after that', format('select set_ff_doc_portal(%L, true)', pg_temp.g('do')), 'ZR/late, made after an Admin released'); rollback to s;
\echo == RKS: reminders: no proforma that is not approved, and only to logins that see invoices
savepoint s; set local session_replication_role = replica; update invoices set due_date = current_date - 3 where id in (pg_temp.g('inv'), pg_temp.g('pf')); set local session_replication_role = origin; select pg_temp.t('pg', 'the nightly job sends them', 'select portal_send_reminders(null)');
select pg_temp.v('pg', 'Admin and Accounts hear of the Tax Invoice, the Viewer of nothing', $q$select string_agg(k || ':' || title, ' ' order by k) from notifications n join t on t.id = n.user_id where n.type = 'invoice_due'$q$, 'aacc:Overdue: invoice ZR/inv aadm:Overdue: invoice ZR/inv'); rollback to s;
\echo == RKS: KYC and the limit also hold for a test login that becomes a real one, or a login moved to another customer
savepoint s; set local session_replication_role = replica; insert into auth.users (id, email) values (pg_temp.id('late1'), 'late1@example.test'); insert into profiles (id, name, email, role, status, tenant_id) values (pg_temp.g('late1'), 'x', 'late1@example.test', 'customer', 'Active', pg_temp.g('R')); set local session_replication_role = origin;
select pg_temp.t('pg', 'a test login', format('insert into portal_accounts (user_id, tenant_id, kind, party_id, portal_role, is_test) values (%L, %L, ''customer'', %L, ''Viewer'', true) returning 1', pg_temp.g('late1'), pg_temp.g('R'), pg_temp.g('B')));
select pg_temp.t('pg', 'made real without KYC', format('update portal_accounts set is_test = false where user_id = %L returning 1', pg_temp.g('late1')), 'KYC is not complete'); select pg_temp.t('pg', 'a login moved to a customer without KYC', format('update portal_accounts set party_id = %L where user_id = %L returning 1', pg_temp.g('B'), pg_temp.g('aview')), 'KYC is not complete');
select pg_temp.t('pg', 'a role change is no new login', format('update portal_accounts set portal_role = ''Accounts'' where user_id = %L returning 1', pg_temp.g('aview'))); rollback to s;
\echo == RKS: receipts are their own; calls about our own work tell a portal login nothing
savepoint s; set local session_replication_role = replica; insert into invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, note) values (pg_temp.g('R'), pg_temp.g('inv'), current_date, 300, 'INR', 'Bank transfer', 'UTR777', 'our own note'), (pg_temp.g('R'), pg_temp.g('pf'), current_date, 5, 'INR', 'Bank transfer', 'UTR888', null); set local session_replication_role = origin;
select pg_temp.v(w, 'receipts', $q$select string_agg(concat_ws(':', invoice_no, amount, reference), ' ') from portal_receipts()$q$, r) from (values ('aadm', 'ZR/inv:300.00:UTR777'), ('aacc', 'ZR/inv:300.00:UTR777'), ('aview', null), ('badm', null), ('admin', null)) x(w, r); rollback to s;
select pg_temp.v(w, 'our own work', format($q$select concat_ws('|', booking_close_blockers(%1$L), (select count(*) from unpaid_release_invoices(null, %1$L)), ff_missing_mandatory(%1$L), rks_arrival_missing(%1$L), (select count(*) from ff_steps_for(%1$L)), party_gstin_gap(%2$L), customer_overdue(%2$L))$q$, pg_temp.g('s1'), pg_temp.g('A')), '{"please ask us"}|0|{}|0') from unnest(array['aadm', 'aview', 'badm']) w;
select pg_temp.v('admin', 'staff as before', format($q$select concat_ws('|', booking_close_blockers(%1$L)::text ~ 'ZR/inv', (select count(*) from unpaid_release_invoices(null, %1$L)), cardinality(ff_missing_mandatory(%1$L)) > 0, customer_overdue(%2$L) is not null)$q$, pg_temp.g('s1'), pg_temp.g('A')), 't|1|t|t');
\echo == RKS: why a document waits: staff read the reason, a portal login only that it waits, and nothing about a booking of someone else
select pg_temp.v('admin', 'staff', format('select release_blocked_reason(null, %L) like %L', pg_temp.g('s1'), '%ZR/%'), 'true');
select pg_temp.v(w, 'a portal login', format('select release_blocked_reason(null, %L)', pg_temp.g('s1')), 'This is not released yet. Please send us a message.') from unnest(array['aadm', 'badm']) w;
\echo rks-on-erp ok
rollback;
