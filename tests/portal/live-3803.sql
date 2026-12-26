-- Live bodies of 26 Dec 2026 that 3803 changes or calls, for staff-db.sql
CREATE OR REPLACE FUNCTION public.rks_portal_home()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_party uuid := public.rks_portal_party();
begin
  if v_party is null then return null; end if;
  return jsonb_build_object(
    'tenant_id', public.auth_tenant_id(),
    'company_code', (select t.portal_code from public.tenants t where t.id = public.auth_tenant_id()),
    'company_name', (select t.name from public.tenants t where t.id = public.auth_tenant_id()),
    'party_name', (select coalesce(p.display_name, p.legal_name) from public.parties p where p.id = v_party),
    'portal_role', (select pa.portal_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id()),
    'active', (select count(*) from public.rks_portal_shipments() s where not s.lc_closed and coalesce(s.workflow_status, '') <> 'Cancelled'),
    'waiting', (select count(*) from public.rks_portal_shipments() s where s.hbl_draft_waiting),
    'arriving_week', (select count(*) from public.rks_portal_shipments() s
                       where not s.lc_closed and coalesce(s.workflow_status, '') <> 'Cancelled' and s.eta between current_date and current_date + 7)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.portal_staff_login_precheck(p_party uuid, p_email text, p_name text, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_email text := lower(btrim(coalesce(p_email, ''))); v_uid uuid; v_prof public.profiles%rowtype;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then
    raise exception 'Only an Admin, or staff with the customer portal box ticked, can add portal logins.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.tenants t where t.id = v_t and 'customer' = any (t.portal_kinds)) then
    raise exception 'This company has no customer portal.' using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = v_t) then
    raise exception 'Party not found in this company.' using errcode = 'no_data_found';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the person''s name.' using errcode = 'check_violation'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then raise exception 'Check the email address.' using errcode = 'check_violation'; end if;
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Viewer') then raise exception 'Pick a role.' using errcode = 'check_violation'; end if;
  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is not null then
    select * into v_prof from public.profiles where id = v_uid;
    if coalesce(v_prof.role, '') not in ('customer', 'agent', '') or exists (select 1 from public.memberships m where m.user_id = v_uid) then
      raise exception 'That email is a staff login. Use another email for the portal.' using errcode = 'restrict_violation';
    end if;
    if exists (select 1 from public.portal_accounts pa where pa.user_id = v_uid and pa.tenant_id = v_t) then
      raise exception 'That email already has a portal login at this company.' using errcode = 'unique_violation';
    end if;
  end if;
  return jsonb_build_object('tenant_id', v_t, 'actor', auth.uid(), 'existing_user', v_uid is not null, 'user_id', v_uid,
                            'portal_url', (select c.portal_url from public.company_email_settings c where c.tenant_id = v_t));
end $function$;

CREATE OR REPLACE FUNCTION public.tg_portal_message_to_staff()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare th public.portal_threads%rowtype; r record;
begin
  if not new.from_portal then return new; end if;
  select * into th from public.portal_threads where id = new.thread_id;
  if not found then return new; end if;
  for r in select m.user_id from public.memberships m where m.tenant_id = th.tenant_id and m.role = 'admin' loop
    perform public.notify_user(th.tenant_id, r.user_id, 'approval_waiting',
      'Portal ' || case when th.portal_kind = 'agent' then 'message from an agent' else 'request' end || ': ' || left(th.topic, 80),
      left(new.body, 200), '/portal-requests');
  end loop;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.decide_login_request(p_request uuid, p_approve boolean, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.portal_login_requests%rowtype; v_me text;
begin
  select * into r from public.portal_login_requests where id = p_request and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if r.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.appr_use('portal_account', (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = r.tenant_id and m.is_approver))) then raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  if r.requested_by = auth.uid() then raise exception 'You raised this request.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.portal_login_requests set status = case when p_approve then 'Approved' else 'Rejected' end where id = r.id;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end,
         decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = case when p_approve then null else p_reason end
   where id = r.approval_id;
end $function$;

CREATE OR REPLACE FUNCTION public.staff_portal_reply(p_thread uuid, p_body text, p_internal boolean, p_files jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_name text; v_files jsonb; v_body text;
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.portal_threads t where t.id = p_thread and t.tenant_id = public.auth_tenant_id()) then
    raise exception 'That request was not found.' using errcode = 'no_data_found';
  end if;
  v_files := public.portal_thread_files(p_thread, p_files, coalesce(p_internal, false));
  v_body := nullif(btrim(coalesce(p_body, '')), '');
  if v_body is null and jsonb_array_length(v_files) = 0 then raise exception 'Write a reply.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, internal, body, files)
  values (p_thread, public.auth_tenant_id(), auth.uid(), v_name, false, coalesce(p_internal, false),
          left(coalesce(v_body, case when jsonb_array_length(v_files) = 1 then 'Attached a file.' else 'Attached ' || jsonb_array_length(v_files) || ' files.' end), 4000), v_files);
  -- An internal note does not move the request in the portal's list.
  if not coalesce(p_internal, false) then update public.portal_threads set updated_at = now() where id = p_thread; end if;
end $function$;

CREATE OR REPLACE FUNCTION public._portal_staff_can(p_user uuid, p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant)
     and (exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin')
          or public.access_new(p_tenant, p_user, (select pr.role from public.profiles pr where pr.id = p_user), 'cust.portal.use'))
$function$;

CREATE OR REPLACE FUNCTION public.portal_kyc_add(p_path text, p_name text, p_kind text, p_expires date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_party uuid := public.portal_me_party(); v_id uuid; r record;
begin
  if v_party is null or public.portal_kind() <> 'customer' then raise exception 'Customer portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('accounts') then raise exception 'Only your company Admin or Accounts can add papers.' using errcode = 'insufficient_privilege'; end if;
  if p_path is null or p_path not like v_party::text || '/portal/%' or p_path like '%..%' then
    raise exception 'Upload the file again.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'party-documents' and o.name = p_path) then
    raise exception 'The file did not arrive. Upload it again.' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.party_documents d where d.storage_path = p_path) then
    raise exception 'That file is already on your profile.' using errcode = 'unique_violation';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Say what the paper is.' using errcode = 'check_violation'; end if;
  insert into public.party_documents (tenant_id, party_id, document_name, storage_path, uploaded_by, doc_kind, expires_on, from_portal, review_status)
  values (public.auth_tenant_id(), v_party, left(btrim(p_name), 120), p_path,
          (select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = auth.uid()),
          nullif(left(btrim(coalesce(p_kind, '')), 40), ''), p_expires, true, 'Waiting')
  returning id into v_id;
  for r in select m.user_id from public.memberships m where m.tenant_id = public.auth_tenant_id() and m.role = 'admin' loop
    perform public.notify_user(public.auth_tenant_id(), r.user_id, 'approval_waiting',
      'KYC paper to check: ' || (select pa.display_name from public.parties pa where pa.id = v_party), left(btrim(p_name), 120),
      '/masters/parties');
  end loop;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.tg_portal_doc_ask_answered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.from_portal and jsonb_array_length(new.files) > 0 then
    update public.portal_doc_asks set status = 'Sent', answered_at = now() where thread_id = new.thread_id and status = 'Open';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_staff_login_finish(p_actor uuid, p_tenant uuid, p_user uuid, p_party uuid, p_name text, p_email text, p_role text, p_new_user boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_actor text; c public.company_email_settings%rowtype; v_party text; v_email text := lower(btrim(p_email)); v_tname text;
begin
  if not public._portal_staff_can(p_actor, p_tenant) then raise exception 'The caller cannot add portal logins here.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = p_tenant) then raise exception 'Party not found in this company.'; end if;
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Viewer') then raise exception 'Pick a role.'; end if;
  if exists (select 1 from public.memberships m where m.user_id = p_user) then raise exception 'That email is a staff login.'; end if;
  select coalesce(nullif(name, ''), 'Staff') into v_actor from public.profiles where id = p_actor;
  if p_new_user then
    update public.profiles set name = left(btrim(p_name), 120), email = v_email, role = 'customer', status = 'Active', tenant_id = p_tenant
     where id = p_user;
  else
    update public.profiles set role = coalesce(role, 'customer'), status = case when status = 'Suspended' and role is null then 'Active' else status end
     where id = p_user and coalesce(role, 'customer') in ('customer', 'agent');
  end if;
  insert into public.portal_accounts (user_id, tenant_id, kind, party_id, portal_role, created_by)
  values (p_user, p_tenant, 'customer', p_party, p_role, v_actor)
  returning id into v_id;
  select * into c from public.company_email_settings where tenant_id = p_tenant;
  select coalesce(nullif(display_name, ''), legal_name) into v_party from public.parties where id = p_party;
  select name into v_tname from public.tenants where id = p_tenant;
  insert into public.notification_outbox
    (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider, last_error,
     from_address, from_name, reply_to, link)
  values
    (p_tenant, 'portal_invite', 'email', v_email, p_user,
     left(coalesce(c.subject_prefix, v_tname) || ': your customer portal login', 200),
     'Hello ' || btrim(p_name) || E',

' || coalesce(c.from_name, v_tname) || ' has given you a customer portal login for ' || coalesce(v_party, 'your company')
       || E'.

Open ' || coalesce(c.portal_url, 'the portal') || ', choose "Forgot password" and enter this email to set your password.'
       || E'

' || coalesce(c.from_name, v_tname),
     'portal_account', v_id::text,
     case when c.from_address is null then 'Skipped' else 'Queued' end,
     case when c.from_address is not null then 'off:' || c.from_address end,
     case when c.from_address is null then 'No sender chosen for this company yet.' end,
     c.from_address, c.from_name, c.reply_to, c.portal_url);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (p_tenant, 'portal_accounts', v_id, 'PORTAL_LOGIN_ADDED', p_actor,
          jsonb_build_object('party_id', p_party, 'email', v_email, 'portal_role', p_role, 'new_login', p_new_user));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_staff_login_remove(p_account uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); r public.portal_accounts%rowtype;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  delete from public.portal_accounts where id = p_account and tenant_id = v_t and kind = 'customer' returning * into r;
  if not found then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (v_t, 'portal_accounts', p_account, 'PORTAL_LOGIN_REMOVED', auth.uid(), jsonb_build_object('party_id', r.party_id, 'user_id', r.user_id));
end $function$;

-- the first "view as" (0122), as far as 3803 changes it
create function public.is_staff_writer() returns boolean language sql stable as $$ select public.auth_role() in ('admin', 'finance', 'documentation') $$;
create function public.view_as_portal(p_account uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_acc public.portal_accounts%rowtype; v_who text;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can view a portal account.' using errcode = 'insufficient_privilege'; end if;
  select * into v_acc from public.portal_accounts where id = p_account and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That portal account does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_who from public.profiles where id = auth.uid();
  return jsonb_build_object('viewer', v_who);
end $$;
