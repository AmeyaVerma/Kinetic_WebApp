-- A second run stops here and changes nothing; 3803_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3803 and signature = '(done)') then raise exception '3803 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3803 (docs/RKS_PORTAL_RULES.md, Siddharth 26 Dec 2026): logins, alerts, activity, papers and "view as customer" for the RKS portal. After 3802.
insert into public._functions_before (migration, signature, body)
select 3803, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('_portal_staff_can', 'portal_staff_login_precheck', 'portal_staff_login_finish', 'decide_login_request', 'portal_party_id', 'portal_kind', 'portal_role',
   'rks_portal_home', 'rks_portal_is_test_login', 'rks_portal_decide_hbl_draft', 'tg_portal_message_to_staff', 'portal_kyc_add', 'staff_doc_ask_set', 'view_as_portal') on conflict do nothing;

-- Rule 3: up to 5 logins for one customer; an Admin can allow more
alter table public.parties add column if not exists portal_login_max int check (portal_login_max between 1 and 50);
-- only an Admin, also for somebody who may edit customers and writes the table directly
create or replace function public.tg_portal_login_max() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.portal_login_max is distinct from (case when tg_op = 'UPDATE' then old.portal_login_max end) and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an Admin can allow more logins.' using errcode = 'insufficient_privilege'; end if;
  return new;
end $$;
drop trigger if exists portal_login_max on public.parties;
create trigger portal_login_max before insert or update of portal_login_max on public.parties for each row execute function public.tg_portal_login_max();
-- set once the login a colleague asked for is made, so the request does not come back when that login is removed later
alter table public.portal_login_requests add column if not exists made_at timestamptz;
-- Rule 2: a request always starts as waiting. Only our side writes the rest.
drop policy if exists "portal login requests start waiting" on public.portal_login_requests;
create policy "portal login requests start waiting" on public.portal_login_requests as restrictive for insert to authenticated
  with check (status = 'Pending' and approval_id is null and made_at is null and created_at = now());
-- Rule 4: the stamp is of the password we gave. Once the person sets their own, it no longer matches and the portal opens.
create table if not exists public.portal_temp_passwords (user_id uuid primary key, stamp text not null, set_at timestamptz not null default now(), set_by uuid);
-- Rule 25
create table if not exists public.portal_activity (id bigint generated always as identity primary key, tenant_id uuid not null, party_id uuid not null, user_id uuid, action text not null, ref text, at timestamptz not null default now());
create index if not exists portal_activity_party on public.portal_activity (tenant_id, party_id, at desc);
alter table public.portal_temp_passwords enable row level security; alter table public.portal_activity enable row level security;
revoke all on public.portal_temp_passwords, public.portal_activity from public, anon, authenticated;

create or replace function public._portal_must_change(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.portal_temp_passwords t join auth.users u on u.id = t.user_id where t.user_id = p_user and t.stamp = md5(coalesce(u.encrypted_password, ''))) $$;
create or replace function public.portal_must_change_password() returns boolean language sql stable security definer set search_path to 'public' as $$ select public._portal_must_change(auth.uid()) $$;
-- service role only, right after the password is set
create or replace function public.portal_temp_password_mark(p_user uuid, p_actor uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.portal_temp_passwords (user_id, stamp, set_by) select u.id, md5(coalesce(u.encrypted_password, '')), p_actor from auth.users u where u.id = p_user
  on conflict (user_id) do update set stamp = excluded.stamp, set_at = now(), set_by = excluded.set_by;
  if not found then raise exception 'That login was not found.'; end if;
  -- history of a new password for a login that exists (a login being made has its own line, and no account yet)
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  select a.tenant_id, 'portal_accounts', a.id, 'UPDATE', p_actor, jsonb_build_object('party_id', a.party_id, 'user_id', a.user_id, 'new_temporary_password', true) from public.portal_accounts a where a.user_id = p_user and a.kind = 'customer';
  insert into public.portal_activity (tenant_id, party_id, user_id, action, ref)
  select a.tenant_id, a.party_id, p_actor, 'Gave a new password', (select coalesce(nullif(p.name, ''), p.email) from public.profiles p where p.id = p_user) from public.portal_accounts a where a.user_id = p_user and a.kind = 'customer';
end $$;

-- Rule 24: an Admin opens the portal as one login sees it. The screen names the login in a header; from then on that request can only read.
create or replace function public._portal_view_as() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare h text := current_setting('request.headers', true); v uuid; v_t uuid;
begin
  if h is null or position('x-sd-view-as' in h) = 0 then return null; end if;
  perform set_config('transaction_read_only', 'on', true);
  v := public.try_uuid(h::json ->> 'x-sd-view-as'); v_t := public.auth_tenant_id();
  if v is null or not exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id where m.user_id = auth.uid() and m.tenant_id = v_t and m.role = 'admin' and p.status = 'Active')
     or not exists (select 1 from public.portal_accounts a where a.id = v and a.tenant_id = v_t and a.kind = 'customer' and public.is_rks_tenant(v_t)) then
    raise exception 'Only an Admin can view the portal as a customer.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
create or replace function public._portal_me() returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce(public._portal_view_as(), (select a.id from public.portal_accounts a where a.user_id = auth.uid() and a.tenant_id = public.auth_tenant_id() limit 1)) $$;
create or replace function public.portal_kind() returns text language sql stable security definer set search_path to 'public' as $$
  select a.kind from public.portal_accounts a where a.id = public._portal_me() $$;
create or replace function public.portal_role() returns text language sql stable security definer set search_path to 'public' as $$
  select a.portal_role from public.portal_accounts a where a.id = public._portal_me() $$;
create or replace function public.portal_party_id() returns uuid language sql stable security definer set search_path to 'public' as $$
  select a.party_id from public.portal_accounts a where a.id = public._portal_me() and not (a.user_id = auth.uid() and public._portal_must_change(a.user_id)) $$;
create or replace function public.rks_portal_is_test_login() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select a.is_test from public.portal_accounts a where a.id = public._portal_me()), false) $$;
create or replace function public.portal_view_as_start(p_account uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare a public.portal_accounts%rowtype; v text;
begin
  select * into a from public.portal_accounts where id = p_account and tenant_id = public.auth_tenant_id() and kind = 'customer';
  if not found or not public.is_admin() or not public.is_rks_tenant(a.tenant_id) then raise exception 'Only an Admin can view the portal as a customer.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(nullif(p.name, ''), p.email) into v from public.profiles p where p.id = a.user_id;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data) values (a.tenant_id, 'portal_accounts', a.id, 'VIEW_AS', auth.uid(), jsonb_build_object('account_user', a.user_id));
  return v;
end $$;

-- Rules 3 and 5, checked before a login is made and again when it is saved
create or replace function public._portal_login_room(p_party uuid) returns void language plpgsql stable security definer set search_path to 'public' as $$
declare p record; k record; n int;
begin
  select x.tenant_id, coalesce(x.portal_login_max, 5) lim into p from public.parties x where x.id = p_party;
  if not public.is_rks_tenant(p.tenant_id) then return; end if;
  select * into k from public.party_kyc_row(p_party);
  if coalesce(k.status, 'None') not in ('Full', 'Not needed') then
    raise exception 'KYC is not complete, so no portal login yet. Missing: %.', coalesce(nullif(array_to_string(k.missing, ', '), ''), 'KYC papers') using errcode = 'restrict_violation'; end if;
  select count(*) into n from public.portal_accounts a where a.tenant_id = p.tenant_id and a.party_id = p_party and a.kind = 'customer' and not coalesce(a.is_test, false);
  if n >= p.lim then raise exception 'This customer already has % logins, which is the limit. Allow one more first.', n using errcode = 'restrict_violation'; end if;
end $$;

-- the same two rules however a login is linked (Permissions, Portal logins writes the table directly), also when a test login becomes a real one or a login moves to another customer.
-- The row itself is not in the count then: it was a test, or it stood under the other customer
create or replace function public.tg_portal_login_room() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'customer' and not coalesce(new.is_test, false) and public.is_rks_tenant(new.tenant_id)
     and (tg_op = 'INSERT' or coalesce(old.is_test, false) or old.kind is distinct from new.kind or old.party_id is distinct from new.party_id) then perform public._portal_login_room(new.party_id); end if;
  return new;
end $$;
drop trigger if exists portal_login_room on public.portal_accounts;
create trigger portal_login_room before insert or update of is_test, party_id, kind on public.portal_accounts for each row execute function public.tg_portal_login_room();

-- What the login card on the customer's page needs, in one read (Admins)
create or replace function public.portal_staff_overview(p_party uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); k record;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) or not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = v_t) then return null; end if;
  select * into k from public.party_kyc_row(p_party);
  return jsonb_build_object('limit', (select coalesce(p.portal_login_max, 5) from public.parties p where p.id = p_party), 'kyc', k.status, 'kyc_missing', to_jsonb(k.missing),
    'must_change', coalesce((select jsonb_agg(a.id) from public.portal_accounts a where a.tenant_id = v_t and a.party_id = p_party and public._portal_must_change(a.user_id)), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'email', r.email, 'role', r.portal_role, 'at', r.created_at, 'approved', r.status = 'Approved') order by r.created_at) from public.portal_login_requests r
       where r.tenant_id = v_t and r.party_id = p_party and (r.status = 'Pending' or (r.status = 'Approved' and r.made_at is null and r.created_at > now() - interval '60 days'
         and not exists (select 1 from public.portal_accounts a join public.profiles p on p.id = a.user_id where a.tenant_id = v_t and lower(p.email) = lower(r.email))))), '[]'),
    'activity', coalesce((select jsonb_agg(to_jsonb(x)) from (select coalesce(nullif(p.name, ''), p.email, 'Removed login') who, a.action, a.ref, a.at from public.portal_activity a left join public.profiles p on p.id = a.user_id
       where a.tenant_id = v_t and a.party_id = p_party order by a.at desc limit 200) x), '[]'));
end $$;
create or replace function public.portal_login_limit_raise(p_party uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); n int;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) or not public.is_admin() then raise exception 'Only an Admin can allow more logins.' using errcode = 'insufficient_privilege'; end if;
  update public.parties set portal_login_max = coalesce(portal_login_max, 5) + 1 where id = p_party and tenant_id = v_t returning portal_login_max into n;
  return n;
end $$;
-- Rule 4: a new temporary password for a login that forgot theirs; the edge function sets it
create or replace function public.portal_staff_login_reset_check(p_account uuid) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); u uuid;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) or not public.is_admin() then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  select a.user_id into u from public.portal_accounts a where a.id = p_account and a.tenant_id = v_t and a.kind = 'customer' and not exists (select 1 from public.memberships m where m.user_id = a.user_id);
  if u is null then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.portal_accounts a where a.user_id = u and a.tenant_id <> v_t) then raise exception 'This person also uses the portal of our other company. Ask them to use Forgot password.' using errcode = 'restrict_violation'; end if;
  return u;
end $$;
-- Rule 26: the portal opens nothing for them from then on. The sign-in account itself stays, because the same person may use the portal of our other company
create or replace function public.portal_staff_logins_close(p_party uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r record; n int := 0;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) or not public.is_admin() then raise exception 'Only an Admin can close logins.' using errcode = 'insufficient_privilege'; end if;
  for r in select a.id from public.portal_accounts a where a.party_id = p_party and a.tenant_id = v_t and a.kind = 'customer' loop perform public.portal_staff_login_remove(r.id); n := n + 1; end loop;
  for r in select q.id from public.portal_login_requests q where q.party_id = p_party and q.tenant_id = v_t and q.status = 'Pending' loop perform public.decide_login_request(r.id, false, 'Portal closed for this customer'); end loop;
  update public.portal_login_requests set made_at = now() where party_id = p_party and tenant_id = v_t and status = 'Approved' and made_at is null;
  return n;
end $$;
-- Rule 7, and every login in one list
create or replace function public.portal_staff_all_logins() returns table(id uuid, party_id uuid, customer text, name text, email text, portal_role text, created_at timestamptz, last_sign_in_at timestamptz, unused boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can see portal logins.' using errcode = 'insufficient_privilege'; end if;
  return query select a.id, a.party_id, coalesce(nullif(p.display_name, ''), p.legal_name), pr.name, pr.email, a.portal_role, a.created_at, u.last_sign_in_at, coalesce(u.last_sign_in_at, a.created_at) < now() - interval '90 days'
    from public.portal_accounts a join public.parties p on p.id = a.party_id join public.profiles pr on pr.id = a.user_id left join auth.users u on u.id = a.user_id
   where a.tenant_id = v_t and a.kind = 'customer' order by 9 desc, 3, 4;
end $$;

-- Rule 25: what is opened or downloaded is noted by the portal screen; answers, payments, messages and papers by the database itself
create or replace function public._portal_note(p_tenant uuid, p_party uuid, p_user uuid, p_action text, p_ref text) returns void language sql security definer set search_path to 'public' as $$
  insert into public.portal_activity (tenant_id, party_id, user_id, action, ref) select p_tenant, p_party, p_user, left(p_action, 60), left(p_ref, 160) $$;
create or replace function public.portal_log(p_action text, p_ref text default null) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_action not in ('Signed in', 'Opened shipment', 'Opened HBL draft', 'Downloaded') or public.portal_kind() is distinct from 'customer' or public.portal_party_id() is null or not public.is_rks_tenant(public.auth_tenant_id()) then return; end if;
  -- the same thing opened again within 10 minutes is one entry; answers, payments and messages below are always written
  if exists (select 1 from public.portal_activity a where a.user_id = auth.uid() and a.tenant_id = public.auth_tenant_id() and a.action = p_action and a.ref is not distinct from left(nullif(btrim(p_ref), ''), 160) and a.at > now() - interval '10 minutes') then return; end if;
  perform public._portal_note(public.auth_tenant_id(), public.portal_party_id(), auth.uid(), p_action, nullif(btrim(p_ref), ''));
end $$;
create or replace function public.tg_portal_activity() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_party uuid := public.portal_party_id();
begin
  if v_party is null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
  if tg_table_name = 'ff_hbl_draft_reviews' then
    if new.status in ('Approved', 'Correction') and new.status is distinct from old.status then
      perform public._portal_note(new.tenant_id, v_party, auth.uid(), case new.status when 'Approved' then 'Approved HBL draft' else 'Asked for an HBL correction' end, (select f.ref || ' draft ' || new.version from public.ff_shipments f where f.id = new.ff_shipment_id)); end if;
  elsif tg_table_name = 'invoices' then
    if new.reported_at is not null and new.reported_at is distinct from old.reported_at then
      perform public._portal_note(new.tenant_id, v_party, auth.uid(), 'Told us about a payment', coalesce(new.zoho_invoice_number, new.invoice_no) || ' · UTR ' || coalesce(new.reported_reference, '-')); end if;
  elsif tg_table_name = 'portal_thread_messages' then
    if new.from_portal then perform public._portal_note(new.tenant_id, v_party, auth.uid(), 'Sent a message', (select t.topic from public.portal_threads t where t.id = new.thread_id)); end if;
  elsif tg_table_name = 'party_documents' then
    if new.from_portal then perform public._portal_note(new.tenant_id, v_party, auth.uid(), 'Sent a KYC paper', new.document_name); end if;
  end if;
  return null;
end $$;
drop trigger if exists zz_portal_activity on public.ff_hbl_draft_reviews;
create trigger zz_portal_activity after update of status on public.ff_hbl_draft_reviews for each row execute function public.tg_portal_activity();
drop trigger if exists zz_portal_activity on public.invoices;
create trigger zz_portal_activity after update of reported_at on public.invoices for each row execute function public.tg_portal_activity();
drop trigger if exists zz_portal_activity on public.portal_thread_messages;
create trigger zz_portal_activity after insert on public.portal_thread_messages for each row execute function public.tg_portal_activity();
drop trigger if exists zz_portal_activity on public.party_documents;
create trigger zz_portal_activity after insert on public.party_documents for each row execute function public.tg_portal_activity();

-- Rule 14: the customer sends a shipment or TDS paper; staff mark it received, or reject it with a reason and it is asked for again
create or replace function public.rks_portal_send_paper(p_ref text, p_type text, p_files jsonb, p_id uuid) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_type text := btrim(coalesce(p_type, ''));
begin
  if public.rks_portal_party() is null or not public.is_rks_tenant(public.auth_tenant_id()) then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if length(v_type) not between 2 and 80 then raise exception 'Say which paper it is.' using errcode = 'check_violation'; end if;
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then raise exception 'Attach the file.' using errcode = 'check_violation'; end if;
  v_id := public.portal_new_thread(p_ref, left(v_type || coalesce(' for ' || nullif(btrim(p_ref), ''), ''), 120), 'Sent the ' || v_type || '.', p_files, p_id);
  insert into public.portal_doc_asks (tenant_id, thread_id, portal_kind, party_id, ff_shipment_id, doc_type, status, asked_by, asked_by_name, answered_at)
  select t.tenant_id, t.id, 'customer', t.party_id, t.ff_shipment_id, v_type, 'Sent', auth.uid(), 'Customer', now() from public.portal_threads t where t.id = v_id;
  return v_id;
end $$;
create or replace function public.staff_doc_ask_reject(p_ask uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.portal_doc_asks%rowtype; v_why text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if length(v_why) < 3 then raise exception 'Say what is wrong, so they can send it again.' using errcode = 'check_violation'; end if;
  select * into a from public.portal_doc_asks where id = p_ask and tenant_id = public.auth_tenant_id() for update;
  if not found or a.status <> 'Sent' then raise exception 'There is no file to reject.' using errcode = 'restrict_violation'; end if;
  perform public.staff_portal_reply(a.thread_id, a.doc_type || ' not accepted: ' || v_why || ' Please send it again here.', false);
  update public.portal_doc_asks set status = 'Open', answered_at = null where id = a.id;
end $$;

-- Rule 19: why the customer does not see an invoice file that was sent (an invoice of that kind is not approved any more)
create or replace function public.staff_portal_papers_held(p_ff uuid) returns table(slot text, why text) language sql stable security definer set search_path to 'public' as $$
  select x.slot, public._portal_paper_wait(f.id, x.slot) from public.ff_shipments f cross join unnest(array['CUST_FREIGHT_INV', 'CUST_LOCAL_INV']) x(slot)
   where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and public.is_staff() and public.acc_gate('rb.documents.view', false) and not public._portal_paper_ok(f.tenant_id, f.id, x.slot) $$;

-- Rules 22 and 23: Admins, and the staff whose access covers it
create or replace function public._portal_alert(p_tenant uuid, p_key text) returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = p_tenant and coalesce(p.status, 'Active') = 'Active' and (m.role = 'admin' or (public.is_rks_tenant(p_tenant) and public.access_new(p_tenant, m.user_id, m.role, p_key))) $$;

do $x$
declare c record; d text; n int;
begin
  for c in select * from (values
    -- rule 1
    ('_portal_staff_can', $a$(m.role = 'admin' or public.access_new($a$, $b$(m.role = 'admin' or not public.is_rks_tenant(p_tenant) and public.access_new($b$),
    ('portal_staff_login_precheck', $a$  if length(btrim(coalesce(p_name, ''))) < 2 then$a$, $b$  perform public._portal_login_room(p_party); -- 3803
  if length(btrim(coalesce(p_name, ''))) < 2 then$b$),
    ('portal_staff_login_finish', $a$  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Viewer') then$a$, $b$  perform 1 from public.parties where id = p_party for update; perform public._portal_login_room(p_party); -- 3803: two at once cannot pass the limit
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Viewer') then$b$),
    ('portal_staff_login_finish', $a$  return v_id;$a$, $b$  if public.is_rks_tenant(p_tenant) then -- 3803: we give the password ourselves, so no "use Forgot password" mail
    update public.notification_outbox set status = 'Skipped', last_error = 'The password is given by RKS.' where event_type = 'portal_invite' and entity_id = v_id::text;
  end if;
  update public.portal_login_requests set made_at = now() where tenant_id = p_tenant and party_id = p_party and lower(email) = v_email and made_at is null;
  return v_id;$b$),
    -- rule 2
    ('decide_login_request', $a$  if r.requested_by = auth.uid() then$a$, $b$  if public.is_rks_tenant(r.tenant_id) and not public.is_admin() then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if; -- 3803
  if r.requested_by = auth.uid() then$b$),
    -- rule 24, the first "view as" of 0122: no page uses it, but it still answered any staff member
    ('view_as_portal', $a$  select name into v_who from$a$, $b$  if v_acc.kind = 'customer' and public.is_rks_tenant(v_acc.tenant_id) and not public.is_admin() then raise exception 'Only an Admin can view the portal as a customer.' using errcode = 'insufficient_privilege'; end if; /* 3803 */
  select name into v_who from$b$),
    ('rks_portal_home', $a$(select pa.portal_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id())$a$, $b$public.portal_role()$b$),
    ('rks_portal_decide_hbl_draft', $a$(m.role in ('admin', 'documentation') or m.user_id = r.sent_by)$a$, $b$(m.role in ('admin', 'documentation') or m.user_id = r.sent_by or m.user_id in (select public._portal_alert(r.tenant_id, 'rb.documents.approve_file.use')))$b$),
    ('tg_portal_message_to_staff', $a$select m.user_id from public.memberships m where m.tenant_id = th.tenant_id and m.role = 'admin' loop$a$, $b$select a user_id from public._portal_alert(th.tenant_id, 'cust.portal.view') a
     union select a from public._portal_alert(th.tenant_id, 'rb.documents.approve_file.use') a where public.is_rks_tenant(th.tenant_id) and jsonb_array_length(coalesce(new.files, '[]')) > 0 loop /* 3803: papers */$b$),
    ('portal_kyc_add', $a$select m.user_id from public.memberships m where m.tenant_id = public.auth_tenant_id() and m.role = 'admin' loop$a$, $b$select a user_id from public._portal_alert(public.auth_tenant_id(), 'rb.documents.approve_file.use') a loop$b$)
  ) v(fn, a, b) loop
    select count(*), max(pg_get_functiondef(p.oid)) into n, d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if n <> 1 or length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception '3803: % is not as expected (%)', c.fn, left(c.a, 60); end if;
    execute replace(d, c.a, c.b);
  end loop;
end $x$;

do $g$ declare s text; begin
  foreach s in array array['portal_must_change_password()', 'portal_view_as_start(uuid)', 'portal_staff_overview(uuid)', 'portal_login_limit_raise(uuid)', 'portal_staff_login_reset_check(uuid)', 'portal_staff_logins_close(uuid)',
                           'portal_staff_all_logins()', 'portal_log(text,text)', 'rks_portal_send_paper(text,text,jsonb,uuid)', 'staff_doc_ask_reject(uuid,text)', 'staff_portal_papers_held(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
  foreach s in array array['_portal_must_change(uuid)', 'portal_temp_password_mark(uuid,uuid)', '_portal_view_as()', '_portal_me()', '_portal_login_room(uuid)', '_portal_note(uuid,uuid,uuid,text,text)', '_portal_alert(uuid,text)', 'tg_portal_activity()', 'tg_portal_login_room()', 'tg_portal_login_max()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', s);
  end loop;
end $g$;
grant execute on function public.portal_temp_password_mark(uuid, uuid) to service_role;
insert into public._functions_before (migration, signature, body) values (3803, '(done)', 'select 1');
notify pgrst, 'reload schema';
