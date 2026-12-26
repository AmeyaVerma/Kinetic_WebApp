-- SQL 3803, included by rules-db.sql before the undo of 3802. docs/RKS_PORTAL_RULES.md gives the rule numbers.
do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if; end $$;
create table auth.users (id uuid primary key, email text, encrypted_password text, last_sign_in_at timestamptz);
alter table public.parties add tenant_id uuid default u(100), add kyc text default 'Full';
alter table public.profiles add role text, add tenant_id uuid;
alter table public.memberships add is_approver boolean default false, add created_at timestamptz default now();
alter table public.portal_accounts add created_by text, add agent_id uuid;
create table public.company_email_settings (tenant_id uuid, subject_prefix text, from_name text, portal_url text, from_address text, reply_to text);
insert into company_email_settings values (u(100), 'RKS', 'RKS', 'https://portal.example', 'x@example.com', null);
alter table public.notification_outbox add if not exists last_error text, add from_address text, add from_name text, add reply_to text, add link text, add created_at timestamptz default now();
create table public.audit_log (tenant_id uuid, table_name text, record_id uuid, action text, actor_id uuid, new_data jsonb);
create table public.approvals (id uuid, status text, decided_by text, decided_at timestamptz, reject_reason text);
create table public.portal_login_requests (id uuid primary key default gen_random_uuid(), tenant_id uuid, party_id uuid, agent_id uuid, requested_by uuid, name text, email text, portal_role text, status text default 'Pending', approval_id uuid, created_at timestamptz default now());
create table public.portal_threads (id uuid primary key, tenant_id uuid, party_id uuid, agent_id uuid, portal_kind text, ff_shipment_id uuid, booking_id uuid, topic text, status text default 'Open', created_by uuid, updated_at timestamptz);
create table public.portal_thread_messages (id uuid default gen_random_uuid(), thread_id uuid, tenant_id uuid, author_user uuid, author_name text, from_portal boolean, internal boolean default false, body text, files jsonb default '[]', created_at timestamptz default now());
create table public.portal_doc_asks (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, thread_id uuid not null unique, portal_kind text not null, party_id uuid, agent_id uuid, booking_id uuid, ff_shipment_id uuid, doc_type text not null, due_on date,
  status text not null default 'Open', asked_by uuid not null, asked_by_name text, created_at timestamptz default now(), answered_at timestamptz, closed_at timestamptz, closed_by uuid);
create table public.party_documents (id uuid primary key default gen_random_uuid(), tenant_id uuid, party_id uuid, document_name text, storage_path text, uploaded_by text, doc_kind text, expires_on date, from_portal boolean, review_status text);
create function public.staff_doc_ask_set() returns void language sql as $$ select $$;
create function public.party_kyc_row(p uuid) returns table(status text, missing text[]) language sql stable as $$ select kyc, case when kyc = 'Full' then '{}'::text[] else array['PAN card', 'GST certificate'] end from public.parties where id = p $$;
create function public.ff_rules_tenant(t uuid) returns boolean language sql stable as $$ select true $$;
create or replace function public.access_new(t uuid, usr uuid, r text, k text) returns boolean language sql stable as $$ select r = 'admin' or (r = 'finance' and k like 'acc.%') or (r = 'documentation' and (k like 'rb.%' or k = 'cust.portal.view')) $$;
create function public.is_admin() returns boolean language sql stable as $$ select public.auth_role() = 'admin' $$;
create function public.is_staff() returns boolean language sql stable as $$ select public.auth_role() <> 'customer' $$;
create function public.appr_use(k text, l boolean) returns boolean language sql stable as $$ select l $$;
create function public.portal_role() returns text language sql stable as $$ select ''::text $$;
create function public.portal_me_party() returns uuid language sql stable as $$ select public.portal_party_id() $$;
create function public.portal_me_agent() returns uuid language sql stable as $$ select null::uuid $$;
create function public.portal_thread_files(t uuid, f jsonb, i boolean default false) returns jsonb language sql stable as $$ select coalesce(f, '[]') $$;
\ir live-3803.sql
-- as on live: the party comes from the login, and roles from portal_role()
create or replace function public.rks_portal_party() returns uuid language sql stable security definer as $$ select case when public.portal_kind() = 'customer' then public.portal_party_id() end $$;
create or replace function public.portal_role_can(a text) returns boolean language sql stable security definer as $$ select case when public.portal_kind() is null then true else coalesce(public.portal_role(), 'Admin') = any (case a when 'accounts' then array['Admin', 'Accounts'] when 'admin' then array['Admin'] else array['Admin', 'Operations', 'Accounts'] end) end $$;
create trigger m1 after insert on public.portal_thread_messages for each row execute function public.tg_portal_doc_ask_answered();
create trigger m2 after insert on public.portal_thread_messages for each row execute function public.tg_portal_message_to_staff();
\ir ../../supabase/migrations/3803_portal_rules_staff_side.sql
\ir ../../supabase/proofs/3803_proof.sql

create function public.new_login(n int, party int, r text default 'Operations') returns uuid language plpgsql as $$ declare j jsonb; begin
  j := public.portal_staff_login_precheck(public.u(party), 'p' || n || '@example.com', 'Person ' || n, r);
  insert into auth.users values (public.u(n), 'p' || n || '@example.com', 'hash-temp-' || n, null); insert into public.profiles (id, name) values (public.u(n), 'x');
  perform public.portal_temp_password_mark(public.u(n), (j ->> 'actor')::uuid);
  return public.portal_staff_login_finish((j ->> 'actor')::uuid, (j ->> 'tenant_id')::uuid, public.u(n), public.u(party), 'Person ' || n, 'p' || n || '@example.com', r, true); end $$;
insert into parties (id, display_name, kyc) values (u(210), 'Fresh Co', 'Partial'), (u(211), 'Overseas Co', 'Not needed'), (u(212), 'Papers Missing Co', 'None');
-- 1, 5
select who(3); select refused('1: staff cannot make a login', 'select new_login(50, 210)', 'Only an Admin');
select who(11); select refused('1: nor can a customer', 'select new_login(50, 210)', 'Only an Admin');
select who(1); select refused('5: no login before KYC, and it says what is missing', 'select new_login(50, 210)', 'Missing: PAN card, GST certificate');
select ok('5: a customer that needs no KYC gets one', new_login(49, 211) is not null);
update parties set kyc = 'Full' where id = u(210); select ok('5: made once KYC is complete', new_login(50, 210, 'Admin') is not null);
select ok('4: no "Forgot password" mail waits to go out', (select bool_and(status = 'Skipped') from notification_outbox where event_type = 'portal_invite'));
-- 4
insert into ff_shipments (id, tenant_id, ref, booking_party_id) values (u(350), u(100), 'FRESH1', u(210));
select who(50); select ok('4: nothing opens on the temporary password', portal_must_change_password() and rks_portal_home() is null and not exists (select 1 from rks_portal_shipments()) and rks_portal_shipment('FRESH1') is null);
update auth.users set encrypted_password = 'own' where id = u(50);
select ok('4: it opens once they set their own', not portal_must_change_password() and rks_portal_home() ->> 'portal_role' = 'Admin' and (select count(*) = 1 from rks_portal_shipments()));
select refused('4: a customer cannot reset anyone', format('select portal_staff_login_reset_check(%L)', (select id from portal_accounts where user_id = u(50))), 'Only an Admin');
select who(1); select ok('4: an Admin can give a new one', portal_staff_login_reset_check((select id from portal_accounts where user_id = u(50))) = u(50));
select ok('25: nothing written yet for the first password', not exists (select 1 from audit_log where new_data ? 'new_temporary_password'));
do $$ begin perform portal_temp_password_mark(u(50), u(1)); end $$;
select ok('25: a new password leaves history: who gave it, to whom', (select count(*) = 1 and bool_and(actor_id = u(1) and new_data ->> 'user_id' = u(50)::text) from audit_log where new_data ? 'new_temporary_password') and (select user_id = u(1) and party_id = u(210) from portal_activity where action = 'Gave a new password'));
delete from portal_activity; delete from portal_temp_passwords where user_id = u(50);
-- 3
do $$ begin for i in 51..54 loop perform new_login(i, 210); end loop; end $$;
select refused('3: five is the limit', 'select new_login(55, 210)', 'already has 5');
select ok('3: an Admin allows one more', portal_login_limit_raise(u(210)) = 6 and new_login(55, 210) is not null);
select who(4); select refused('3: nor by writing the customer row', format('update parties set portal_login_max = 50 where id = %L', u(210)), 'Only an Admin can allow more');
select refused('3: nor on a new customer', format('insert into parties (id, display_name, portal_login_max) values (%L, %L, 9)', u(219), 'x'), 'Only an Admin can allow more'); update parties set display_name = 'Fresh Co', portal_login_max = portal_login_max where id = u(210);
select refused('3: staff cannot', format('select portal_login_limit_raise(%L)', u(210)), 'Only an Admin');
-- 2
insert into portal_login_requests (id, tenant_id, party_id, requested_by, name, email, portal_role) values (u(700), u(100), u(210), u(50), 'New', 'new@example.com', 'Viewer'), (u(701), u(100), u(210), u(50), 'Two', 'two@example.com', 'Viewer');
update memberships set is_approver = true where user_id = u(2);
select who(2); select refused('2: an approver who is not an Admin cannot', format('select decide_login_request(%L, true)', u(700)), 'Only an Admin');
select who(1); select decide_login_request(u(700), true);
select ok('2: approved but not made yet stays in the list', jsonb_array_length(portal_staff_overview(u(210)) -> 'requests') = 2);
select who(3); select ok('the card is for Admins', portal_staff_overview(u(210)) is null);
-- 25
select who(50); select portal_log('Signed in'); select portal_log('Signed in'); select portal_log('Opened shipment', 'FRESH1'); select portal_log('Made up', 'x');
select who(3); select portal_log('Signed in');
select ok('25: noted once, only known actions, only customers', (select count(*) = 2 from portal_activity));
-- 14, 22, 23
delete from notifications; select who(50);
do $$ begin perform rks_portal_send_paper('FRESH1', 'Commercial invoice', '[{"path":"a"}]', u(800)); end $$;
select ok('14: the paper waits to be checked', (select status = 'Sent' and ff_shipment_id = u(350) from portal_doc_asks where thread_id = u(800)));
select ok('23: Admins and the documentation desk hear of it, others do not', (select array_agg(user_id order by user_id) = array[u(1), u(3)] from notifications));
select ok('25: a message is noted by the database', exists (select 1 from portal_activity where action = 'Sent a message' and ref like 'Commercial invoice%'));
select refused('14: a file is needed', format('select rks_portal_send_paper(%L, %L, %L, %L)', 'FRESH1', 'TDS certificate', '[]', u(801)), 'Attach');
select refused('8: not on another customer''s shipment', format('select rks_portal_send_paper(%L, %L, %L, %L)', 'DEMO1', 'Packing list', '[{"path":"a"}]', u(801)), 'not found');
select refused('14: a customer cannot judge it', format('select staff_doc_ask_reject(%L, %L)', (select id from portal_doc_asks), 'x y z'), 'Not allowed');
select who(3); select refused('14: a rejection needs a reason', format('select staff_doc_ask_reject(%L, %L)', (select id from portal_doc_asks), ''), 'what is wrong');
do $$ begin perform staff_doc_ask_reject((select id from portal_doc_asks), 'Not signed.'); end $$;
select ok('14: rejected: asked again, with the reason', (select status = 'Open' from portal_doc_asks) and exists (select 1 from portal_thread_messages where not from_portal and body like '%Not signed.%'));
insert into ff_doc_files (id, tenant_id, ff_shipment_id, slot, version, visible_to_portal) values (u(550), u(100), u(350), 'HBL_DRAFT', 1, true); insert into ff_hbl_draft_reviews (id, tenant_id, ff_shipment_id, doc_file_id, version) values (u(650), u(100), u(350), u(550), 1);
delete from notifications; select who(50); do $$ begin perform rks_portal_decide_hbl_draft(u(650), true); end $$;
select ok('22: an HBL answer reaches Admins and documentation', (select array_agg(user_id order by user_id) = array[u(1), u(3)] from notifications) and exists (select 1 from portal_activity where action = 'Approved HBL draft'));
-- 24
select set_config('t.acc', (select id::text from portal_accounts where user_id = u(51)), false);
create function public.as_seen(q text) returns text language plpgsql as $$ declare r text; begin
  perform set_config('request.headers', json_build_object('x-sd-view-as', current_setting('t.acc'))::text, false); execute q into r; return r; end $$;
select who(1); select ok('24: opening the view is written down', portal_view_as_start(current_setting('t.acc')::uuid) = 'Person 51'); select ok('24: with who and when', exists (select 1 from audit_log where action = 'VIEW_AS' and actor_id = u(1)));
begin; select ok('24: an Admin sees that login''s bookings and role, though its password is still temporary', as_seen('select string_agg(ref, '','') from rks_portal_shipments()') = 'FRESH1' and rks_portal_home() ->> 'portal_role' = 'Operations'); rollback;
begin; select ok('24: money stays hidden as it is for them', as_seen('select count(*) from rks_portal_payable()') = '0'); rollback;
begin; select set_config('t.r', as_seen('select portal_kind()'), false); select refused('24: nothing can be changed', 'insert into notifications (body) values (''x'')', 'read-only'); rollback;
begin; select refused('24: no message', format('select as_seen(%L)', format('select portal_new_thread(%L, %L, %L, %L, %L)', 'FRESH1', 'Hello', 'Hi', '[]', u(809))), 'read-only'); rollback;
begin; select refused('24: no answer', format('select as_seen(%L)', format('select rks_portal_decide_hbl_draft(%L, false, %L)', u(650), 'wrong')), 'read-only'); rollback;
select who(3); begin; select refused('24: staff cannot', format('select as_seen(%L)', 'select portal_kind()'), 'Only an Admin'); rollback;
select who(11); begin; select refused('24: nor another customer', format('select as_seen(%L)', 'select portal_kind()'), 'Only an Admin'); rollback;
select set_config('request.headers', '', false); select who(3); select refused('24: staff cannot through the first view as either', format('select view_as_portal(%L)', current_setting('t.acc')), 'Only an Admin');
select who(1); select ok('24: an Admin can', view_as_portal(current_setting('t.acc')::uuid) is not null); select ok('24: without it an Admin is staff again', portal_kind() is null);
-- 7
update portal_accounts set created_at = now() - interval '100 days' where user_id = u(52);
select ok('7: unused logins stand first and still work', (select array_agg(email) filter (where unused) = array['p52@example.com'] from portal_staff_all_logins()));
-- 26, 6
insert into portal_login_requests (id, tenant_id, party_id, requested_by, name, email, portal_role, status) values (u(702), u(100), u(210), u(50), 'Made', 'p54@example.com', 'Viewer', 'Approved');
update portal_login_requests set made_at = now() where id = u(702); select portal_staff_login_remove((select id from portal_accounts where user_id = u(54)));
select ok('2: a request already used does not come back', portal_staff_overview(u(210)) -> 'requests' @> '[{"email":"new@example.com","approved":true}]' and (portal_staff_overview(u(210)) -> 'requests')::text not like '%p54@%');
select refused('5: nor past the table itself', format('insert into portal_accounts (user_id, tenant_id, party_id, kind) values (%L, %L, %L, %L)', u(1), u(100), u(212), 'customer'), 'KYC is not complete');
do $$ begin perform new_login(56, 210); end $$; insert into portal_login_requests (tenant_id, party_id, requested_by, name, email, portal_role) values (u(100), u(210), u(50), 'Six', 'p57@example.com', 'Viewer');
select ok('26: all closed in one press', portal_staff_logins_close(u(210)) = 6); select ok('26: none left, and no request either', not exists (select 1 from portal_accounts where party_id = u(210)) and (select status = 'Rejected' from portal_login_requests where id = u(701)));
select who(50); select ok('6: it stops at once', rks_portal_home() is null and not exists (select 1 from rks_portal_shipments())); select ok('26: the bookings stay', (select count(*) = 1 from ff_shipments where booking_party_id = u(210)));
select who(1); \ir ../../supabase/migrations/3803_undo.sql
select ok('3803 undone', to_regclass('public.portal_activity') is null and to_regprocedure('public._portal_me()') is null and not exists (select 1 from _functions_before where migration = 3803)); select who(3);
