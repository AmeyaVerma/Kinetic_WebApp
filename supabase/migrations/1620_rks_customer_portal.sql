-- 1620 RKS customer portal (features 19 Dec 2026, section 4, approved by Siddharth: "Add the portals", "Go with this").
--
-- What this adds on top of the portal already live (1200-1213):
--   1. Staff add a customer portal login from the party page. The login is made by the edge function portal-login-create
--      (service role, no mail is sent by it); portal_staff_login_precheck runs as the staff member, portal_staff_login_finish
--      as the service role. The invite mail is queued in notification_outbox (nothing sends it while ERP mail is off).
--      portal_staff_logins / portal_staff_login_role / portal_staff_login_remove for the list on the party page.
--   2. Portal logins made this way do not count toward the 50-account cap in handle_new_user, and customer/agent profiles
--      stop counting toward it, so the cap stays a cap on staff logins (Ameya raised it to 50 on 17 Dec, 1282).
--   3. (receipts are the payment build's portal_receipts, SQL 1600s)
--   4. rks_portal_statement(from, to): customer statement (published invoices, debit and credit notes, receipts, TDS,
--      advances), opening balance, running balance in INR. Downloaded as PDF and Excel on the portal.
--   5. rks_portal_detention(): detention running per box on the customer's own import boxes (days over and the amount
--      from the line's slabs). No line name, no buy or rebate.
-- Tenant-scoped; every portal read goes through rks_portal_party(), so a customer only ever sees its own rows.

-- 0. audit_log takes the portal login actions this file writes (the live check refused them; found 19 Dec, same block as
--    1650 F0, added here by DEV 36 on 22 Dec so 1620 works without 1650; 1650 then sees them and skips).
-- Built from the live list, so actions other builds added since stay.
do $$
declare v_def text; v_list text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def is null then return; end if;
  -- Every upper-case word in the check is an action, apart from the SQL words around them (works for both the
  -- ARRAY['A'::text, ...] and the '{A,B}' forms, so a second run never loses an action).
  select array_agg(distinct m[1]) into v_list from regexp_matches(v_def, '([A-Z][A-Z_]+)', 'g') as m where m[1] not in ('CHECK', 'ANY', 'ARRAY');
  if coalesce(cardinality(v_list), 0) < 10 then raise exception 'audit_log_action_check not read: %', v_def; end if;
  if v_list @> array['PORTAL_LOGIN_ADDED', 'PORTAL_LOGIN_ROLE', 'PORTAL_LOGIN_REMOVED'] then return; end if;
  v_list := array(select distinct x from unnest(v_list || array['PORTAL_LOGIN_ADDED', 'PORTAL_LOGIN_ROLE', 'PORTAL_LOGIN_REMOVED']) x order by 1);
  alter table public.audit_log drop constraint audit_log_action_check;
  execute format('alter table public.audit_log add constraint audit_log_action_check check (action = any (%L::text[]))', v_list);
end $$;

-- 2. Account cap -------------------------------------------------------------------------------------------------------
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare user_count int; default_tenant uuid; v_portal boolean := coalesce(new.raw_app_meta_data ->> 'sd_portal_login', '') = 'true';
begin
  -- 1620: staff logins only. A customer or agent portal login made by staff (app metadata, which only the service role can
  -- set) does not count, and existing customer/agent profiles do not count either.
  select count(*) into user_count from public.profiles where coalesce(role, '') not in ('customer', 'agent');
  if user_count >= 50 and not v_portal then raise exception 'account_limit_reached: maximum of 50 accounts allowed'; end if;
  select id into default_tenant from public.tenants order by created_at limit 1;
  if user_count = 0 and not v_portal then
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, 'admin', 'Active', default_tenant);
  else
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, null, 'Suspended', default_tenant);
  end if;
  return new;
end $function$;

-- 1. Staff add a portal login ------------------------------------------------------------------------------------------
-- Who may: an Admin of this company, or staff with the "Customer portal access tab: do" box ticked.
create or replace function public._portal_staff_can(p_user uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant)
     and (exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin')
          or public.access_new(p_tenant, p_user, (select pr.role from public.profiles pr where pr.id = p_user), 'cust.portal.use'))
$function$;
revoke all on function public._portal_staff_can(uuid, uuid) from public, anon, authenticated;

-- Runs as the staff member (through the edge function, with their token). Checks everything that does not need the
-- service role and says whether the email already has a login (then only this company's portal access is added).
create or replace function public.portal_staff_login_precheck(p_party uuid, p_email text, p_name text, p_role text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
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
revoke all on function public.portal_staff_login_precheck(uuid, text, text, text) from public, anon;
grant execute on function public.portal_staff_login_precheck(uuid, text, text, text) to authenticated;

-- Service role only. Repeats the checks (the edge function passes the actor it was told), makes the profile a live
-- customer login, links it to the party and queues the invite mail. Never sends anything.
create or replace function public.portal_staff_login_finish(p_actor uuid, p_tenant uuid, p_user uuid, p_party uuid, p_name text, p_email text,
                                                            p_role text, p_new_user boolean)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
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
    -- An outside login that already exists (a customer of the other company): only make sure it can sign in.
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
     'Hello ' || btrim(p_name) || E',\n\n' || coalesce(c.from_name, v_tname) || ' has given you a customer portal login for ' || coalesce(v_party, 'your company')
       || E'.\n\nOpen ' || coalesce(c.portal_url, 'the portal') || ', choose "Forgot password" and enter this email to set your password.'
       || E'\n\n' || coalesce(c.from_name, v_tname),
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
revoke all on function public.portal_staff_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.portal_staff_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean) to service_role;

-- The portal logins of one party, for the party page.
create or replace function public.portal_staff_logins(p_party uuid)
returns table (id uuid, user_id uuid, name text, email text, portal_role text, created_at timestamptz, created_by text,
               last_sign_in_at timestamptz, invite_status text, is_test boolean)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then return; end if;
  return query
  select pa.id, pa.user_id, pr.name, pr.email, pa.portal_role, pa.created_at, pa.created_by, u.last_sign_in_at,
         (select o.status from public.notification_outbox o where o.event_type = 'portal_invite' and o.entity_id = pa.id::text order by o.created_at desc limit 1),
         coalesce(pa.is_test, false)
    from public.portal_accounts pa
    join public.profiles pr on pr.id = pa.user_id
    left join auth.users u on u.id = pa.user_id
   where pa.tenant_id = v_t and pa.party_id = p_party and pa.kind = 'customer'
   order by pa.created_at;
end $function$;
revoke all on function public.portal_staff_logins(uuid) from public, anon;
grant execute on function public.portal_staff_logins(uuid) to authenticated;

create or replace function public.portal_staff_login_role(p_account uuid, p_role text) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Viewer') then raise exception 'Pick a role.' using errcode = 'check_violation'; end if;
  update public.portal_accounts set portal_role = p_role where id = p_account and tenant_id = v_t and kind = 'customer';
  if not found then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (v_t, 'portal_accounts', p_account, 'PORTAL_LOGIN_ROLE', auth.uid(), jsonb_build_object('portal_role', p_role));
end $function$;
revoke all on function public.portal_staff_login_role(uuid, text) from public, anon;
grant execute on function public.portal_staff_login_role(uuid, text) to authenticated;

-- Removing a login takes away this company's portal access only. The sign-in itself stays (it may be used at the other
-- company); with no portal access anywhere it simply sees "not recognised" on every company address.
create or replace function public.portal_staff_login_remove(p_account uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); r public.portal_accounts%rowtype;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  delete from public.portal_accounts where id = p_account and tenant_id = v_t and kind = 'customer' returning * into r;
  if not found then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (v_t, 'portal_accounts', p_account, 'PORTAL_LOGIN_REMOVED', auth.uid(), jsonb_build_object('party_id', r.party_id, 'user_id', r.user_id));
end $function$;
revoke all on function public.portal_staff_login_remove(uuid) from public, anon;
grant execute on function public.portal_staff_login_remove(uuid) to authenticated;

-- 3. Receipts: left to the payment build (feature 1, SQL 1600s: portal_receipts with receipt numbers).

-- 4. Statement ---------------------------------------------------------------------------------------------------------
-- Published sales documents only (never a proforma, an unpublished invoice or one held for a TDS letter). Amounts in INR,
-- with the document's own currency and amount alongside. Opening balance = everything before p_from (and the party's
-- opening balance, when its date is before p_from).
create or replace function public.rks_portal_statement(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_party uuid := public.rks_portal_party(); v_t uuid := public.auth_tenant_id(); v_test boolean := public.rks_portal_is_test_login();
        v_from date := coalesce(p_from, date '2000-01-01'); v_to date := coalesce(p_to, (now() at time zone 'Asia/Kolkata')::date);
        v_all jsonb; v_open numeric; p public.parties%rowtype;
begin
  if v_party is null then return null; end if;
  if v_to < v_from then raise exception 'The end date is before the start date.' using errcode = 'check_violation'; end if;
  select * into p from public.parties where id = v_party;
  with inv as (
    select i.id, i.doc_kind, i.currency, i.grand_total, i.paid_at, i.paid_amount,
           coalesce(i.invoice_date, i.created_at::date) d,
           coalesce(i.zoho_invoice_number, i.invoice_no, i.erp_ref, 'Document') ref,
           coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) inr,
           f.ref booking
      from public.invoices i left join public.ff_shipments f on f.id = i.ff_shipment_id
     where i.tenant_id = v_t and i.type = 'AR' and i.party_id = v_party and i.published_to_portal
       and i.cancelled_at is null and i.deleted_at is null and (not coalesce(i.is_test, false) or v_test)
       and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')
       and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note')
       and not (i.doc_kind = 'Tax Invoice' and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))
  ), rc as (
    select r.received_on, r.amount, r.tds_amount, inv.ref inv_ref, inv.booking, inv.currency inv_cur,
           case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end k
      from public.invoice_receipts r join inv on inv.id = r.invoice_id
     where r.voided_at is null and (not coalesce(r.is_test, false) or v_test)
       and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id)
  ), st (d, kind, ref, booking, currency, amount, debit, credit, sort) as (
    select inv.d, case inv.doc_kind when 'Tax Invoice' then 'Invoice' when 'Debit Note' then 'Debit note' else 'Credit note' end, inv.ref, inv.booking,
           inv.currency, inv.grand_total,
           case when inv.doc_kind = 'Credit Note' then 0 else round(inv.inr, 2) end,
           case when inv.doc_kind = 'Credit Note' then round(inv.inr, 2) else 0 end, 1
      from inv
    union all
    select rc.received_on, 'Payment received', 'Payment for ' || rc.inv_ref, rc.booking, rc.inv_cur, rc.amount, 0, round(rc.amount * rc.k, 2), 2
      from rc where rc.amount <> 0
    union all
    select rc.received_on, 'TDS deducted', 'TDS on ' || rc.inv_ref, rc.booking, rc.inv_cur, rc.tds_amount, 0, round(rc.tds_amount * rc.k, 2), 3
      from rc where coalesce(rc.tds_amount, 0) <> 0
    union all
    select inv.paid_at::date, 'Payment received', 'Payment for ' || inv.ref, inv.booking, inv.currency, coalesce(inv.paid_amount, inv.grand_total), 0,
           round(coalesce(inv.paid_amount, inv.grand_total) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), 2
      from inv
     where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null
       and not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null and (not coalesce(r.is_test, false) or v_test))
    union all
    select a.paid_on, 'Advance received', 'Advance', null, a.currency, a.amount, 0, round(a.amount_inr, 2), 4
      from public.party_advances a
     where a.tenant_id = v_t and a.party_id = v_party and a.voided_at is null and a.direction = 'Received'
  )
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'kind', kind, 'ref', ref, 'booking', booking, 'currency', currency, 'amount', amount,
                                               'debit', debit, 'credit', credit, 'sort', sort)), '[]'::jsonb)
    into v_all from st where d is not null;

  v_open := coalesce((select sum((e->>'debit')::numeric - (e->>'credit')::numeric) from jsonb_array_elements(v_all) e where (e->>'date')::date < v_from), 0)
          + case when p.opening_balance is not null and (p.opening_balance_date is null or p.opening_balance_date < v_from) then p.opening_balance else 0 end;
  return jsonb_build_object('party', coalesce(nullif(p.display_name, ''), p.legal_name), 'gstin', p.gstin,
    'company', (select t.name from public.tenants t where t.id = v_t),
    -- the letterhead for the PDF: company name, address and tax numbers only (no bank or internal settings)
    'company_block', (select jsonb_build_object('legal_name', cs.legal_name, 'address', cs.corporate_address, 'tel', cs.tel,
                                                'email', coalesce(cs.docs_email, cs.email), 'website', cs.website, 'gstin', cs.gstin, 'pan', cs.pan,
                                                'cin', cs.cin, 'registered_office', cs.registered_office, 'tagline', cs.tagline)
                        from public.company_settings cs where cs.tenant_id = v_t),
    'from', v_from, 'to', v_to, 'opening', round(v_open, 2),
    'rows', coalesce((select jsonb_agg(e - 'sort' order by (e->>'date')::date, (e->>'sort')::int, e->>'ref') from jsonb_array_elements(v_all) e
                       where (e->>'date')::date between v_from and v_to), '[]'::jsonb));
end $function$;
revoke all on function public.rks_portal_statement(date, date) from public, anon;
grant execute on function public.rks_portal_statement(date, date) to authenticated;

-- 5. Detention running per box --------------------------------------------------------------------------------------------
create or replace function public.rks_portal_detention()
returns table (ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
               days_used integer, days_left integer, over_days integer, amount numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $function$
  select d.ref, d.container_no, d.size_type, d.discharged_on, d.returned_on, d.free_days, d.free_ends_on, d.days_used, d.days_left,
         d.over_days, d.expected, d.currency, d.risk, d.risk_rank
    from public._detention_rows(public.auth_tenant_id(), public.rks_portal_is_test_login()) d
    join public.ff_shipments s on s.id = d.ff_id
   where public.rks_portal_party() is not null
     and d.container_no is not null
     and not s.is_consol_parent
     and public.rks_portal_party() in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text))
   order by d.risk_rank, d.free_ends_on nulls last, d.ref, d.container_no
$function$;
revoke all on function public.rks_portal_detention() from public, anon;
grant execute on function public.rks_portal_detention() to authenticated;
