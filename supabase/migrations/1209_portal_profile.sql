-- 1209 Portal company profile, KYC and saved parties (pack R09, KC11, KA12). PREPARED, NOT APPLIED.
--   * portal_profile(): everything the profile page shows, in one read, for the signed-in portal login only.
--       customer: company facts with IEC, GSTIN and PAN masked, credit terms, sales contact, KYC papers, people, login requests
--       agent:    office facts set by Kinetic (name, ports, contact). No bank, compliance or KYC (KA12).
--   * KYC papers: a customer's Admin or Accounts login uploads to party-documents under <party>/portal/..., then
--     portal_kyc_add() records it as Waiting for staff to check. Staff accept or reject with staff_kyc_decide(), which
--     tells the customer (bell, and email when their toggle is on, through 1207).
--     The portal sees only papers it uploaded and papers staff marked as KYC (doc_kind set); other party papers stay staff only.
--   * Closes a gap in 0016: the party-documents read policy let any signed-in login of the company read any party's folder.
--     Staff keep exactly what they had; a portal login now reads only its own <party>/portal/ folder.
--   * portal_invite(): the company Admin asks for a new login (portal_login_requests, approved by staff as before).
--     It replaces the browser insert, which wrote the party id into agent_id for agent offices.
--   * portal_saved_parties: shippers, consignees and notify parties a Kinetic customer keeps for quick booking requests (KC11).
-- A change to locked details (name, IEC, GSTIN, PAN, address) is a request: the page calls portal_new_thread (1203).
-- Needs 1203, 1204 and 1207. Apply on a Supabase branch first and run 1209_proof.sql.

-- KYC papers ---------------------------------------------------------------------------------------------------------------
alter table public.party_documents add column if not exists doc_kind text;
alter table public.party_documents add column if not exists expires_on date;
alter table public.party_documents add column if not exists from_portal boolean not null default false;
alter table public.party_documents add column if not exists review_status text check (review_status in ('Waiting', 'Accepted', 'Rejected'));
alter table public.party_documents add column if not exists review_note text;
alter table public.party_documents add column if not exists reviewed_at timestamptz;

create or replace function public.portal_mask(p text) returns text language sql immutable as $function$
  select case when p is null or btrim(p) = '' then null
              when length(btrim(p)) <= 4 then repeat('•', length(btrim(p)))
              else repeat('•', length(btrim(p)) - 4) || right(btrim(p), 4) end
$function$;

-- Storage policies run as the signed-in login, so they call these granted helpers (portal_me_party itself is server only).
create or replace function public.party_folder_readable(p_name text) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select public.portal_kind() is null
      or ((storage.foldername(p_name))[1] = public.portal_me_party()::text and (storage.foldername(p_name))[2] = 'portal')
$function$;
revoke all on function public.party_folder_readable(text) from public, anon;
grant execute on function public.party_folder_readable(text) to authenticated;

create or replace function public.portal_kyc_folder_mine(p_name text) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select public.portal_kind() = 'customer'
     and public.portal_me_party() is not null
     and (storage.foldername(p_name))[1] = public.portal_me_party()::text
     and (storage.foldername(p_name))[2] = 'portal'
     and public.portal_role_can('accounts')
$function$;
revoke all on function public.portal_kyc_folder_mine(text) from public, anon;
grant execute on function public.portal_kyc_folder_mine(text) to authenticated;

drop policy if exists "party-documents read" on storage.objects;
create policy "party-documents read"
  on storage.objects for select
  using (
    bucket_id = 'party-documents'
    and exists (select 1 from public.parties p where p.id::text = (storage.foldername(name))[1] and p.tenant_id = public.auth_tenant_id())
    and public.party_folder_readable(name)
  );

drop policy if exists "party-documents portal insert" on storage.objects;
create policy "party-documents portal insert"
  on storage.objects for insert
  with check (
    bucket_id = 'party-documents'
    and public.portal_kyc_folder_mine(name)
  );

create or replace function public.portal_kyc_add(p_path text, p_name text, p_kind text, p_expires date)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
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
revoke all on function public.portal_kyc_add(text, text, text, date) from public, anon;
grant execute on function public.portal_kyc_add(text, text, text, date) to authenticated;

-- Staff accept or reject a paper the customer sent. Accepting it also makes it a KYC paper the customer sees.
create or replace function public.staff_kyc_decide(p_doc uuid, p_accept boolean, p_note text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare d public.party_documents%rowtype;
begin
  if not (public.is_staff() and public.can_write_masters()) then raise exception 'You cannot check KYC papers.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.party_documents where id = p_doc and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That paper was not found.' using errcode = 'no_data_found'; end if;
  if not p_accept and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say why it is rejected.' using errcode = 'check_violation'; end if;
  update public.party_documents
     set review_status = case when p_accept then 'Accepted' else 'Rejected' end,
         review_note = nullif(btrim(coalesce(p_note, '')), ''), reviewed_at = now(),
         doc_kind = coalesce(doc_kind, case when p_accept then 'KYC' end)
   where id = p_doc;
  if d.from_portal then
    perform public.portal_notify_party(d.tenant_id, d.party_id, 'customer', 'upload_decided',
      d.document_name || case when p_accept then ' was accepted' else ' was rejected' end,
      case when p_accept then null else btrim(p_note) end, '/profile');
  end if;
end $function$;
revoke all on function public.staff_kyc_decide(uuid, boolean, text) from public, anon;
grant execute on function public.staff_kyc_decide(uuid, boolean, text) to authenticated;

-- Saved parties (Kinetic customer) -----------------------------------------------------------------------------------------
create table if not exists public.portal_saved_parties (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id),
  owner_party uuid not null references public.parties(id) on delete cascade,
  role       text not null check (role in ('Shipper', 'Consignee', 'Notify party')),
  name       text not null check (length(btrim(name)) between 2 and 120),
  address    text check (length(address) <= 400),
  contact    text check (length(contact) <= 120),
  email      text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  phone      text check (length(phone) <= 40),
  tax_id     text check (length(tax_id) <= 40),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists portal_saved_parties_owner_idx on public.portal_saved_parties (tenant_id, owner_party, role, name);
alter table public.portal_saved_parties enable row level security;
drop policy if exists "staff read saved parties" on public.portal_saved_parties;
create policy "staff read saved parties" on public.portal_saved_parties for select
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff());
-- Portal reads and writes go through the functions below.

create or replace function public.portal_saved_parties_list()
returns setof public.portal_saved_parties language sql stable security definer set search_path to 'public' as $function$
  select * from public.portal_saved_parties s
   where s.tenant_id = public.auth_tenant_id() and s.owner_party = public.portal_me_party() and public.portal_kind() = 'customer'
   order by s.role, lower(s.name)
$function$;
revoke all on function public.portal_saved_parties_list() from public, anon;
grant execute on function public.portal_saved_parties_list() to authenticated;

create or replace function public.portal_saved_party_save(p_id uuid, p_role text, p_name text, p_address text, p_contact text,
                                                          p_email text, p_phone text, p_tax_id text)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_party uuid := public.portal_me_party(); v_id uuid;
begin
  if v_party is null or public.portal_kind() <> 'customer' then raise exception 'Customer portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('operations') then raise exception 'Your login cannot change saved parties.' using errcode = 'insufficient_privilege'; end if;
  if p_id is null then
    if (select count(*) from public.portal_saved_parties where owner_party = v_party) >= 200 then
      raise exception 'You have 200 saved parties. Remove one first.' using errcode = 'check_violation';
    end if;
    insert into public.portal_saved_parties (tenant_id, owner_party, role, name, address, contact, email, phone, tax_id, created_by)
    values (public.auth_tenant_id(), v_party, p_role, btrim(p_name), nullif(btrim(p_address), ''), nullif(btrim(p_contact), ''),
            nullif(lower(btrim(p_email)), ''), nullif(btrim(p_phone), ''), nullif(btrim(p_tax_id), ''), auth.uid())
    returning id into v_id;
  else
    update public.portal_saved_parties
       set role = p_role, name = btrim(p_name), address = nullif(btrim(p_address), ''), contact = nullif(btrim(p_contact), ''),
           email = nullif(lower(btrim(p_email)), ''), phone = nullif(btrim(p_phone), ''), tax_id = nullif(btrim(p_tax_id), ''), updated_at = now()
     where id = p_id and owner_party = v_party and tenant_id = public.auth_tenant_id()
    returning id into v_id;
    if v_id is null then raise exception 'That saved party was not found.' using errcode = 'no_data_found'; end if;
  end if;
  return v_id;
end $function$;
revoke all on function public.portal_saved_party_save(uuid, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.portal_saved_party_save(uuid, text, text, text, text, text, text, text) to authenticated;

create or replace function public.portal_saved_party_delete(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.portal_role_can('operations') or public.portal_kind() is distinct from 'customer' then
    raise exception 'Your login cannot change saved parties.' using errcode = 'insufficient_privilege';
  end if;
  delete from public.portal_saved_parties where id = p_id and owner_party = public.portal_me_party() and tenant_id = public.auth_tenant_id();
end $function$;
revoke all on function public.portal_saved_party_delete(uuid) from public, anon;
grant execute on function public.portal_saved_party_delete(uuid) to authenticated;

-- Invite a colleague ---------------------------------------------------------------------------------------------------------
create or replace function public.portal_invite(p_name text, p_email text, p_role text)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_kind text := public.portal_kind(); v_party uuid := public.portal_me_party(); v_agent uuid := public.portal_me_agent(); v_id uuid;
        v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_party is null and v_agent is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('admin') then raise exception 'Only your company Admin can invite people.' using errcode = 'insufficient_privilege'; end if;
  if p_role not in ('Admin', 'Operations', 'Accounts', 'Viewer') and not (v_kind = 'agent' and p_role = 'Gate moves') then
    raise exception 'Pick a role.' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Give their name.' using errcode = 'check_violation'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then raise exception 'Check the email address.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.portal_login_requests r where r.tenant_id = public.auth_tenant_id() and lower(r.email) = v_email and r.status = 'Pending') then
    raise exception 'There is already a request for that email.' using errcode = 'unique_violation';
  end if;
  insert into public.portal_login_requests (tenant_id, party_id, agent_id, requested_by, name, email, portal_role)
  values (public.auth_tenant_id(),
          case when v_kind = 'customer' then v_party end,
          v_agent,
          auth.uid(), left(btrim(p_name), 120), v_email, p_role)
  returning id into v_id;
  return v_id;
end $function$;
revoke all on function public.portal_invite(text, text, text) from public, anon;
grant execute on function public.portal_invite(text, text, text) to authenticated;

-- The profile page in one read -----------------------------------------------------------------------------------------------
create or replace function public.portal_profile() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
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
             'creditLimit', coalesce(nullif(ca.credit_limit, 0), p.credit_limit_amount), 'creditCurrency', ca.credit_currency,
             'salesContact', coalesce(nullif(btrim(ca.sales_owner), ''), nullif(btrim(p.sales_person), '')))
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
revoke all on function public.portal_profile() from public, anon;
grant execute on function public.portal_profile() to authenticated;
