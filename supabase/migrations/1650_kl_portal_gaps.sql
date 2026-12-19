-- 1650: Kinetic customer and agent portal gaps (Siddharth 19 Dec 2026, main chat features list section 4, "Add the portals", "Go with this").
--
--   A. kl_customer_lifecycle(p_booking)     the booking's lifecycle (18 Dec Kinetic lifecycle) as the customer may see it:
--                                           customer-facing steps only, done date, boxes done of total, planned date.
--   B. kl_customer_receipts()                receipts against the customer's own portal invoices.
--   C. (statement download: built on the page from A/B, same maths as the staff statement)
--   D. kl_customer_detention(p_booking)      detention running per box: chargeable days so far and the amount so far.
--   E. kl_agent_my_agreement()               the agent's own agency agreement and its charges, read only.
--   F. portal_staff_agent_login_precheck / _finish / _logins   staff add an agent portal login from the agent page (the
--                                           customer side is 1620's, shared with RKS). Does not need 1620 first.
--   G. kl_portal_company / kl_portal_report_payment   Pay now: bank details and the customer's payment advice.
--
-- Nothing here returns buy rates, rebate, profit or another party's rows. Every portal function checks the login kind and
-- the booking or party itself (security definer), the same way 1010 does. RKS and Fedrex behaviour is unchanged.
-- Undo: 1650_undo.sql. Checks: 1650_proof.sql.

begin;

-- A. Lifecycle ------------------------------------------------------------------------------------------------------
-- Only these step keys ever leave the database. Internal steps (rates, MBL, Zoho, agent SOA, close, CFS nomination,
-- survey, pre-alert) never do.
create or replace function public.kl_customer_lifecycle_keys() returns text[]
language sql immutable as $$
  select array[
    'lc_booking_received', 'lc_carrier_confirmed', 'lc_vessel_fixed', 'lc_si', 'lc_vgm', 'lc_sb_leo',
    'lc_hbl_draft_sent', 'lc_hbl_draft_approved', 'lc_hbl_released', 'lc_onboard_sent',
    'lc_origin_confirmation', 'lc_eta_updated', 'lc_hbl_issued', 'lc_can_sent', 'lc_do_released',
    'lc_freight_invoice', 'lc_local_invoice', 'lc_payment_received',
    'cro_issued', 'gate_out', 'stuffing_done', 'gate_in', 'vessel_load', 'vessel_sailed', 'tranship',
    'vessel_arrived', 'discharge', 'port_out', 'cfs_in', 'cfs_out', 'delivery', 'empty_return']
$$;

create or replace function public.kl_customer_lifecycle(p_booking uuid)
returns table (step_key text, done_at timestamptz, boxes_done integer, boxes_total integer, planned_on date)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_keys text[] := public.kl_customer_lifecycle_keys(); v_total int;
begin
  perform public.kl_portal_check('customer');
  if not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  select count(distinct upper(btrim(c.container_no))) into v_total
    from public.booking_containers bc join public.containers c on c.id = bc.container_id
   where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated');
  -- Older bookings have no allocation rows: fall back to the box numbers typed on the booking, then to the marked boxes.
  v_total := greatest(coalesce(v_total, 0),
    coalesce((select cardinality(b.container_nos) from public.bookings b where b.id = p_booking), 0),
    (select count(distinct upper(btrim(a.container_no)))::int from public.container_activity_marks a where a.booking_id = p_booking));
  return query
  with ticks as (
    select m.key k, max(m.completed_at) at_, null::int n
      from public.booking_milestones m
     where m.booking_id = p_booking and m.key = any (v_keys) and m.completed_at is not null
     group by m.key),
  marks as (
    select a.key k, max(a.completed_at) at_, count(distinct upper(btrim(a.container_no)))::int n
      from public.container_activity_marks a
     where a.booking_id = p_booking and a.key = any (v_keys) and a.completed_at is not null
     group by a.key),
  plans as (
    select p.step_key k, p.planned_on from public.kl_step_plans p where p.booking_id = p_booking and p.step_key = any (v_keys)),
  ks as (select k from ticks union select k from marks union select k from plans)
  select ks.k,
         coalesce(t.at_, case when coalesce(v_total, 0) = 0 or m.n >= v_total then m.at_ end),
         m.n, case when m.k is not null or ks.k not like 'lc\_%' then nullif(v_total, 0) end,
         pl.planned_on
    from ks left join ticks t on t.k = ks.k left join marks m on m.k = ks.k left join plans pl on pl.k = ks.k;
end $$;

-- B. Receipts -------------------------------------------------------------------------------------------------------
-- The same invoice set the portal's Invoices page shows (kl_customer_invoices), so a receipt never points at a hidden invoice.
create or replace function public.kl_customer_receipts()
returns table (receipt_id uuid, invoice_id uuid, invoice_number text, booking_id uuid, booking_ref text, received_on date,
               amount numeric, tds_amount numeric, currency text, mode text, reference text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  return query
  select r.id, i.invoice_id, i.number, i.booking_id, i.booking_ref, r.received_on, r.amount, coalesce(r.tds_amount, 0),
         coalesce(r.currency, i.currency), r.mode, r.reference
    from public.kl_customer_invoices(null) i
    join public.invoice_receipts r on r.invoice_id = i.invoice_id
   where r.voided_at is null and not coalesce(r.is_test, false)
   order by r.received_on desc nulls last, r.created_at desc;
end $$;

-- C. Statement of account -------------------------------------------------------------------------------------------
-- No function of its own: the page builds it from kl_customer_invoices and kl_customer_receipts with the same maths as
-- the staff statement (src/lib/statement.ts), so both always agree.

-- D. Detention running per box --------------------------------------------------------------------------------------
-- The same day-by-day slab walk as kl_dnd_amount (1005), for the customer's own boxes only. kl_dnd_amount itself stays
-- staff-only. Today counts as a day, as on the staff D&D page. A returned box shows its final amount.
create or replace function public._kl_dnd_running(p_booking uuid, p_container uuid) returns numeric
language plpgsql stable security definer set search_path to 'public' as $$
declare k record; v_total numeric := 0; d date; n int; r numeric; v_is40 boolean;
begin
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found or k.clock_start is null or k.tariff_id is null then return 0; end if;
  v_is40 := k.size_group like '40%' or k.size_group like '45%';
  d := k.clock_start;
  while d <= coalesce(k.clock_end, public.kl_local_date(now())) loop
    n := (d - k.clock_start + 1) - k.slab_base_days;
    if (d - k.clock_start + 1) > k.free_days and n >= 1 then
      select case when v_is40 then s.rate_40 else s.rate_20 end into r
        from public.dnd_tariff_slabs s where s.tariff_id = k.tariff_id and s.from_day <= n and (s.to_day is null or s.to_day >= n)
       order by s.from_day desc limit 1;
      v_total := v_total + coalesce(r, 0);
    end if;
    d := d + 1;
  end loop;
  return v_total;
end $$;
revoke all on function public._kl_dnd_running(uuid, uuid) from public, anon, authenticated;

create or replace function public.kl_customer_detention(p_booking uuid default null)
returns table (booking_id uuid, booking_ref text, container_no text, size_group text, clock_start date, clock_end date,
               free_days integer, chargeable_days integer, amount_so_far numeric, rate_today numeric, currency text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('customer');
  if p_booking is not null and not public.portal_can_see_booking(p_booking) then raise exception 'Booking not found' using errcode = '42501'; end if;
  return query
  select b.id, b.booking_ref, k.container_no, k.size_group, k.clock_start, k.clock_end, k.free_days, k.chargeable_days,
         public._kl_dnd_running(b.id, k.container_id),
         case when k.chargeable_days > 0 and k.clock_end is null then
           (select case when k.size_group like '40%' or k.size_group like '45%' then s.rate_40 else s.rate_20 end
              from public.dnd_tariff_slabs s where s.tariff_id = k.tariff_id
               and s.from_day <= (k.days_used - k.slab_base_days) and (s.to_day is null or s.to_day >= (k.days_used - k.slab_base_days))
             order by s.from_day desc limit 1) end,
         (select t.currency from public.dnd_tariffs t where t.id = k.tariff_id)
    from public.bookings b cross join lateral public.kl_box_clock(b.id) k
   where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.booking_party_id = public.portal_party_id()::text
     and not coalesce(b.voided, false) and not coalesce(b.cancelled, false) and not coalesce(b.is_test, false)
     and (p_booking is null or b.id = p_booking)
     and k.clock_start is not null
     and (p_booking is not null or k.clock_end is null)
   order by b.booking_ref, k.container_no;
end $$;

-- E. The agent's own agreement --------------------------------------------------------------------------------------
-- Read only. The current agreement first, then older ones. The internal note and who made it never leave.
create or replace function public.kl_agent_my_agreement() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'ref', g.ref, 'port', g.port, 'status', g.status, 'valid_from', g.valid_from, 'valid_to', g.valid_to,
             'current', g.status = 'active' and g.valid_from <= current_date and (g.valid_to is null or g.valid_to >= current_date),
             'currency', g.currency, 'commission_basis', g.commission_basis, 'commission_value', g.commission_value,
             'commission_scope', g.commission_scope, 'own_handling_per_box', g.own_handling_per_box,
             'dnd_kinetic_share_pct', g.dnd_kinetic_share_pct, 'free_days_dry', g.free_days_dry, 'free_days_special', g.free_days_special,
             'payment_terms_days', g.payment_terms_days, 'signed_copy_name', g.signed_copy_name,
             'charges', coalesce((select jsonb_agg(jsonb_build_object('charge_name', c.charge_name, 'rate_20', c.rate_20, 'rate_40', c.rate_40,
                                    'rate_text', c.rate_text, 'currency', c.currency, 'collected_by', c.collected_by, 'kinetic_share_pct', c.kinetic_share_pct)
                                    order by c.sort, c.charge_name)
                                  from public.kl_agency_agreement_charges c where c.agreement_id = g.id), '[]'::jsonb))
           order by (g.status = 'active') desc, g.valid_from desc)
      from public.kl_agency_agreements g
     where g.agent_id = public.portal_agent_id() and g.tenant_id = public.auth_tenant_id()
       and g.status in ('active', 'ended', 'expired')), '[]'::jsonb);
end $$;

-- F0. audit_log takes the portal login actions (1620 writes them too, and the live check refused them on 19 Dec).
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

-- F. Staff add an agent portal login from the agent's page -----------------------------------------------------------
-- The agent twin of 1620's customer functions. Until 1620 is applied, a new portal login counts toward the 50-login cap.
-- Same "who may" rule, same queued invite (nothing is sent while ERP mail is off), same audit row.
-- Same definition as 1620's (who may add portal logins), repeated so 1650 does not wait for 1620. Applying either first is fine.
create or replace function public._portal_staff_can(p_user uuid, p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant)
     and (exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin')
          or public.access_new(p_tenant, p_user, (select pr.role from public.profiles pr where pr.id = p_user), 'cust.portal.use'))
$function$;
revoke all on function public._portal_staff_can(uuid, uuid) from public, anon, authenticated;

create or replace function public.portal_staff_agent_login_precheck(p_agent uuid, p_email text, p_name text, p_role text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_email text := lower(btrim(coalesce(p_email, ''))); v_uid uuid; v_prof public.profiles%rowtype;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then
    raise exception 'Only an Admin, or staff with the customer portal box ticked, can add portal logins.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.tenants t where t.id = v_t and 'agent' = any (t.portal_kinds)) then
    raise exception 'This company has no agent portal.' using errcode = 'restrict_violation';
  end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_t) then
    raise exception 'Agent not found in this company.' using errcode = 'no_data_found';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the person''s name.' using errcode = 'check_violation'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then raise exception 'Check the email address.' using errcode = 'check_violation'; end if;
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Gate moves', 'Viewer') then raise exception 'Pick a role.' using errcode = 'check_violation'; end if;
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
revoke all on function public.portal_staff_agent_login_precheck(uuid, text, text, text) from public, anon;
grant execute on function public.portal_staff_agent_login_precheck(uuid, text, text, text) to authenticated;

create or replace function public.portal_staff_agent_login_finish(p_actor uuid, p_tenant uuid, p_user uuid, p_agent uuid, p_name text, p_email text,
                                                                  p_role text, p_new_user boolean)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_id uuid; v_actor text; c public.company_email_settings%rowtype; v_agent text; v_email text := lower(btrim(p_email)); v_tname text; v_url text;
begin
  if not public._portal_staff_can(p_actor, p_tenant) then raise exception 'The caller cannot add portal logins here.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = p_tenant) then raise exception 'Agent not found in this company.'; end if;
  if coalesce(p_role, '') not in ('Admin', 'Operations', 'Accounts', 'Gate moves', 'Viewer') then raise exception 'Pick a role.'; end if;
  if exists (select 1 from public.memberships m where m.user_id = p_user) then raise exception 'That email is a staff login.'; end if;
  select coalesce(nullif(name, ''), 'Staff') into v_actor from public.profiles where id = p_actor;
  if p_new_user then
    update public.profiles set name = left(btrim(p_name), 120), email = v_email, role = 'agent', status = 'Active', tenant_id = p_tenant
     where id = p_user;
  else
    update public.profiles set role = coalesce(role, 'agent'), status = case when status = 'Suspended' and role is null then 'Active' else status end
     where id = p_user and coalesce(role, 'agent') in ('customer', 'agent');
  end if;
  insert into public.portal_accounts (user_id, tenant_id, kind, agent_id, portal_role, created_by)
  values (p_user, p_tenant, 'agent', p_agent, p_role, v_actor)
  returning id into v_id;

  select * into c from public.company_email_settings where tenant_id = p_tenant;
  select name into v_agent from public.agents where id = p_agent;
  select name into v_tname from public.tenants where id = p_tenant;
  v_url := case when c.portal_url is not null then rtrim(c.portal_url, '/') || '/agent' end;
  insert into public.notification_outbox
    (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider, last_error,
     from_address, from_name, reply_to, link)
  values
    (p_tenant, 'portal_invite', 'email', v_email, p_user,
     left(coalesce(c.subject_prefix, v_tname) || ': your agent portal login', 200),
     'Hello ' || btrim(p_name) || E',\n\n' || coalesce(c.from_name, v_tname) || ' has given you an agent portal login for ' || coalesce(v_agent, 'your office')
       || E'.\n\nOpen ' || coalesce(v_url, 'the agent portal') || ', choose "Forgot password" and enter this email to set your password.'
       || E'\n\n' || coalesce(c.from_name, v_tname),
     'portal_account', v_id::text,
     case when c.from_address is null then 'Skipped' else 'Queued' end,
     case when c.from_address is not null then 'off:' || c.from_address end,
     case when c.from_address is null then 'No sender chosen for this company yet.' end,
     c.from_address, c.from_name, c.reply_to, v_url);

  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (p_tenant, 'portal_accounts', v_id, 'PORTAL_LOGIN_ADDED', p_actor,
          jsonb_build_object('agent_id', p_agent, 'email', v_email, 'portal_role', p_role, 'new_login', p_new_user));
  return v_id;
end $function$;
revoke all on function public.portal_staff_agent_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.portal_staff_agent_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean) to service_role;

-- The portal logins of one agent, for the agent page.
create or replace function public.portal_staff_agent_logins(p_agent uuid)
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
   where pa.tenant_id = v_t and pa.agent_id = p_agent and pa.kind = 'agent'
   order by pa.created_at;
end $function$;
revoke all on function public.portal_staff_agent_logins(uuid) from public, anon;
grant execute on function public.portal_staff_agent_logins(uuid) to authenticated;

-- G. Pay now (feature 1 revised 19 Dec: no gateway) -----------------------------------------------------------------
-- Kinetic's name, address and bank details for the Pay now panel and the statement PDF: INR bank from company_settings,
-- USD from the default bank in master_banks. Company facts only, nothing about other parties.
create or replace function public.kl_portal_company() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v jsonb;
begin
  perform public.kl_portal_check();
  select jsonb_build_object('legal_name', cs.legal_name, 'address', cs.corporate_address, 'tel', cs.tel, 'email', coalesce(cs.docs_email, cs.email),
           'website', cs.website, 'gstin', cs.gstin, 'pan', cs.pan, 'cin', cs.cin, 'registered_office', cs.registered_office,
           'bank_name', cs.bank_name, 'account_no', cs.bank_account, 'ifsc', cs.bank_ifsc,
           'usd', (select jsonb_build_object('bank_name', coalesce(mb.usd_bank_name, mb.name), 'account_no', mb.usd_account_no, 'swift', coalesce(mb.usd_swift, mb.swift))
                     from public.master_banks mb where mb.tenant_id = cs.tenant_id and coalesce(mb.active, true) and mb.usd_account_no is not null
                    order by mb.is_default desc nulls last, mb.created_at limit 1))
    into v from public.company_settings cs where cs.tenant_id = public.auth_tenant_id();
  return coalesce(v, '{}'::jsonb);
end $$;

-- Unpaid portal invoices of this Kinetic customer (empty for anyone else, never an error, so a storage policy can use it).
create or replace function public.kl_portal_unpaid_invoice_ids() returns setof uuid
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.portal_kind() is distinct from 'customer' or not public.kl_tenant(public.auth_tenant_id()) then return; end if;
  return query select x.invoice_id from public.kl_customer_invoices(null) x where x.status = 'Unpaid';
end $$;

-- The customer's payment advice against one unpaid invoice. Same columns as RKS (1202); staff confirm against the bank.
-- Also raises the usual payment_proof request so it shows on Approvals and Portal requests as before.
create or replace function public.kl_portal_report_payment(p_invoice uuid, p_paid_on date, p_amount numeric, p_reference text, p_proof_path text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare v_inv record;
begin
  perform public.kl_portal_check('customer');
  select x.* into v_inv from public.kl_customer_invoices(null) x where x.invoice_id = p_invoice and x.status = 'Unpaid';
  if not found then raise exception 'That invoice was not found or is already paid.' using errcode = 'no_data_found'; end if;
  if not public.portal_role_can('accounts') then
    raise exception 'Your login can view invoices but not send payment details. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  if p_paid_on is null or p_paid_on > public.kl_local_date(now()) + 1 then raise exception 'Enter the date you paid.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount you paid.'; end if;
  if coalesce(btrim(p_reference), '') = '' then raise exception 'Enter the bank reference (UTR).'; end if;
  if p_proof_path is not null and split_part(p_proof_path, '/', 1) <> public.auth_tenant_id()::text
     or p_proof_path is not null and split_part(p_proof_path, '/', 3) <> p_invoice::text then
    raise exception 'Bad file path.'; end if;
  update public.invoices set reported_paid_on = p_paid_on, reported_amount = round(p_amount, 2), reported_reference = left(btrim(p_reference), 80),
         reported_proof_path = p_proof_path, reported_at = now(), reported_by = auth.uid()
   where id = p_invoice;
  perform public.kl_portal_request('payment_proof', v_inv.booking_id,
    jsonb_build_object('invoice_id', p_invoice, 'invoice_no', v_inv.number, 'reference', left(btrim(p_reference), 80), 'paid_on', p_paid_on,
                       'file_name', case when p_proof_path is not null then regexp_replace(p_proof_path, '^.*/', '') end,
                       'note', 'Payment advice for ' || coalesce(v_inv.number, 'invoice') || ', UTR ' || left(btrim(p_reference), 80)),
    null);
end $$;

-- The proof bucket from 1208 now takes a Kinetic customer's advice for one of its unpaid invoices too. RKS unchanged.
drop policy if exists "portal-payment-proofs insert" on storage.objects;
create policy "portal-payment-proofs insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'portal-payment-proofs'
    and public.portal_kind() = 'customer'
    and public.portal_role_can('accounts')
    and (storage.foldername(name))[1] = public.auth_tenant_id()::text
    and (storage.foldername(name))[2] = 'payment-proofs'
    and case when public.kl_tenant(public.auth_tenant_id())
             then public.try_uuid((storage.foldername(name))[3]) in (select public.kl_portal_unpaid_invoice_ids())
             else public.try_uuid((storage.foldername(name))[3]) in (select x.id from public.rks_portal_invoices() x where x.paid_at is null) end
  );

-- Grants -------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['kl_customer_lifecycle(uuid)', 'kl_customer_receipts()', 
                           'kl_customer_detention(uuid)', 'kl_agent_my_agreement()', 'kl_portal_company()',
                           'kl_portal_unpaid_invoice_ids()', 'kl_portal_report_payment(uuid, date, numeric, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
