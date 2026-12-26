-- Added by kl-shared-db.sh after 3800 to 3804: the parts of 3520, 3560 and 3620 the portal functions lean on, more than one company, and what the checks need of them.
alter table public.tenants add company_kind text; update public.tenants set company_kind = 'rks';
insert into public.tenants (id, portal_kinds, portal_code, name, company_kind) values (u(1100), '{customer,agent}', 'kinetic', 'Kinetic demo', 'kinetic'), (u(1200), '{}', 'fedrex', 'Fedrex demo', 'fedrex');
create table public.kl_settings (tenant_id uuid, key text, value jsonb, note text, updated_by text, primary key (tenant_id, key));
insert into public.kl_settings values (u(1100), 'kinetic_rules', 'true', null, null), (u(1100), 'portal_money_roles', 'true', null, null); -- on since 3637
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('t.ten', true), '')::uuid, public.u(100)) $$;
create or replace function public.is_rks_tenant(p uuid) returns boolean language sql stable security definer as $$ select exists (select 1 from public.tenants t where t.id = p and t.company_kind = 'rks') $$;
create function public.kl_tenant(p uuid) returns boolean language sql stable security definer as $$ select public._kl_feature(p, 'kinetic_rules') $$;
create function public._kl_feature(p_tenant uuid, p_key text) returns boolean language sql stable security definer as $$ select coalesce((select s.value = 'true'::jsonb from public.kl_settings s where s.tenant_id = p_tenant and s.key = p_key), false) $$;
create function public.feature_on(p_tenant uuid, p_key text) returns boolean language sql stable security definer as $$ select public.is_rks_tenant(p_tenant) or public._kl_feature(p_tenant, p_key) $$;
CREATE OR REPLACE FUNCTION public._kl_portal_money()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when public._kl_feature(public.auth_tenant_id(), 'portal_money_roles') then public.portal_role_can('accounts') else true end
$function$;
-- access: 'kdocs' is Kinetic staff with the NVOCC documents tick only
create or replace function public.access_new(t uuid, usr uuid, r text, k text) returns boolean language sql stable as $$
  select r = 'admin' or (r = 'finance' and k like 'acc.%') or (r = 'documentation' and (k like 'rb.%' or k = 'cust.portal.view')) or (r = 'kdocs' and k = 'kb.documents.use') or (r = 'kfull' and k in ('cust.portal.use', 'cust.portal.view', 'rb.documents.share_portal.use')) $$;
create or replace function public._detention_rows(t uuid, b boolean) returns table(ff_id uuid, ref text, container_no text, size_type text, discharged_on date, returned_on date, free_days int, free_ends_on date, days_used int, days_left int, over_days int,
  expected numeric, currency text, risk text, risk_rank int) language sql stable as $$ select f.id, f.ref, 'DEMU1234567', '20GP', current_date - 20, null::date, 14, current_date - 6, 20, -6, 6, 45000::numeric, 'INR', 'late', 1 from public.ff_shipments f where f.tenant_id = t and f.ref in ('DEMO1', 'KF1') $$;
-- NVOCC tables, as far as 3810 to 3812 read them
alter table public.bookings add primary key (id), add tenant_id uuid, add module text default 'nvocc', add booking_party_id text;
create table public.bls (id uuid primary key);
create function public.portal_can_see_booking(b uuid) returns boolean language sql stable security definer as $$ select exists (select 1 from public.bookings x where x.id = b and x.tenant_id = public.auth_tenant_id() and public.portal_kind() = 'customer' and x.booking_party_id = public.portal_party_id()::text) $$;
create function public.portal_agent_id() returns uuid language sql stable security definer as $$ select a.agent_id from public.portal_accounts a where a.user_id = auth.uid() $$;
create or replace function public.portal_me_agent() returns uuid language sql stable as $$ select public.portal_agent_id() $$;
create policy "portal-payment-proofs insert" on storage.objects for insert to authenticated with check (bucket_id = 'portal-payment-proofs' and split_part(name, '/', 3)::uuid in (select x.id from public.rks_portal_invoices() x where x.paid_at is null));
-- live bodies of 26 Dec 2026 not used by the RKS tests: the call with a file, and the two that 3811 and 3812 change
CREATE OR REPLACE FUNCTION public.rks_portal_documents()
 RETURNS TABLE(id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select d.id, s.ref, d.slot, d.version, d.file_name, d.uploaded_at
    from public.ff_doc_files d
    join public.rks_portal_shipments() s on s.id = d.ff_shipment_id
   where d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and public._rks_portal_slot_mine(d.slot)
   order by d.uploaded_at desc
$function$;
CREATE OR REPLACE FUNCTION public.rks_portal_hbl_draft_file(p_review uuid)
 RETURNS TABLE(tenant_id uuid, storage_path text, file_name text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  select r.tenant_id, d.storage_path, d.file_name
    from public.ff_hbl_draft_reviews r join public.ff_doc_files d on d.id = r.doc_file_id
   where r.id = p_review and r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn'
     and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded'
     and public.rks_portal_owns_ff(r.ff_shipment_id);
end $function$;
create function public.notify_admins(t uuid, a text, b text, c text, d text) returns void language sql as $$ insert into public.notifications select t, m.user_id, a, b, c, d from public.memberships m where m.tenant_id = t and m.role = 'admin' $$;
alter table public.approvals add tenant_id uuid, add entity_type text, add summary text, add requested_by text, add requested_by_user uuid;
create function public._kl_approval_link(t uuid, k text, i uuid) returns text language sql stable as $$ select '/approvals'::text $$;
CREATE OR REPLACE FUNCTION public.tg_notify_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.ff_rules_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' and new.status = 'Pending' then
    perform public.notify_admins(new.tenant_id, 'approval_waiting', 'Approval waiting', coalesce(new.summary, new.entity_type) || ' · asked by ' || coalesce(new.requested_by, 'someone'), public._kl_approval_link(new.tenant_id, new.entity_type, new.id));
  elsif tg_op = 'UPDATE' and old.status = 'Pending' and new.status in ('Approved', 'Rejected') and new.requested_by_user is not null then
    perform public.notify_user(new.tenant_id, new.requested_by_user, 'request_decided', 'Your request was ' || lower(new.status),
      coalesce(new.summary, new.entity_type) || case when new.status = 'Rejected' and new.reject_reason is not null then ' · ' || new.reject_reason else '' end, public._kl_approval_link(new.tenant_id, new.entity_type, new.id));
  end if;
  return new;
end $function$;
create trigger zz_notify_approval after insert or update of status on public.approvals for each row execute function public.tg_notify_approval();
create function public.portal_mask(t text) returns text language sql immutable as $$ select t $$;
create table public.agents (id uuid, tenant_id uuid, name text, code text, country text, ports_covered text, contact_person text, phone text, email text);
create table public.customer_accounts (party_id uuid, tenant_id uuid, payment_terms text, credit_limit numeric, credit_currency text, sales_owner text);
alter table public.parties add address_line text, add city text, add state text, add postal_code text, add country text, add address_raw text, add iec text, add gstin text, add pan text, add email text, add phone text, add credit_limit_days int, add credit_limit_amount numeric, add sales_person text;
alter table public.party_documents add uploaded_at timestamptz default now(), add review_note text;
CREATE OR REPLACE FUNCTION public.portal_profile()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_party uuid := public.portal_me_party(); v_kind text := public.portal_kind();
        v_agent uuid := public.portal_me_agent(); v_company jsonb; v_docs jsonb := '[]'::jsonb;
begin
  if v_party is null and v_agent is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if v_kind = 'agent' then
    select jsonb_build_object('name', a.name, 'code', a.code, 'country', a.country, 'ports', a.ports_covered,
                              'contact', a.contact_person, 'phone', a.phone, 'email', a.email)
      into v_company from public.agents a where a.id = v_agent and a.tenant_id = v_t;
  else
    select jsonb_build_object('legalName', p.legal_name, 'displayName', p.display_name,
             'address', coalesce(nullif(concat_ws(', ', p.address_line, p.city, p.state, p.postal_code, p.country), ''), p.address_raw),
             'iec', public.portal_mask(p.iec), 'gstin', public.portal_mask(p.gstin), 'pan', public.portal_mask(p.pan),
             'email', p.email, 'phone', p.phone,
             'paymentTerms', ca.payment_terms, 'creditDays', p.credit_limit_days,
             'creditLimit', case when not public.feature_on(v_t, 'credit_limit_off') then coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount) end, 'creditCurrency', ca.credit_currency,
             'salesContact', case when not public.is_rks_tenant(v_t) then coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), '')) end)
      into v_company
      from public.parties p left join public.customer_accounts ca on ca.party_id = p.id and ca.tenant_id = p.tenant_id
     where p.id = v_party and p.tenant_id = v_t;
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.document_name, 'kind', d.doc_kind, 'expiresOn', d.expires_on,
                                                 'uploadedAt', d.uploaded_at, 'fromPortal', d.from_portal, 'status', d.review_status,
                                                 'note', d.review_note,
                                                 'path', case when d.storage_path like v_party::text || '/portal/%' then d.storage_path end)
                              order by d.uploaded_at desc), '[]'::jsonb)
      into v_docs
      from public.party_documents d
     where d.party_id = v_party and d.tenant_id = v_t and (d.from_portal or d.doc_kind is not null);
  end if;
  return jsonb_build_object(
    'kind', v_kind, 'role', public.portal_role(), 'partyId', case when v_kind = 'customer' then v_party end, 'company', coalesce(v_company, '{}'::jsonb), 'documents', v_docs,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(nullif(btrim(pr.name), ''), pr.email), 'email', pr.email,
                                                           'role', pa.portal_role, 'me', pa.user_id = auth.uid())
                                         order by lower(coalesce(pr.name, pr.email))), '[]'::jsonb)
                 from public.portal_accounts pa join public.profiles pr on pr.id = pa.user_id
                where pa.tenant_id = v_t and pa.kind = v_kind
                  and case when v_kind = 'agent' then pa.agent_id = v_agent else pa.party_id = v_party end),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'email', r.email, 'role', r.portal_role, 'status', r.status,
                                                             'createdAt', r.created_at) order by r.created_at desc), '[]'::jsonb)
                   from (select * from public.portal_login_requests r
                          where r.tenant_id = v_t
                            and case when v_kind = 'agent' then r.agent_id = v_agent else r.party_id = v_party end
                          order by r.created_at desc limit 20) r));
end $function$;
revoke all on function public._portal_staff_can(uuid, uuid) from public, anon, authenticated; -- as on live
create function public.can_read_invoices() returns boolean language sql stable as $$ select public.auth_role() in ('admin', 'finance') $$;
create function public.kl_sees_amounts() returns boolean language sql stable as $$ select public.auth_role() = 'admin' $$;
