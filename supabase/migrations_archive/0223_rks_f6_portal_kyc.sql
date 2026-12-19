-- 0223: F6 portal terms, staff KYC gaps (brief RKS_F6_PROFIT_PORTAL_KYC). NOT APPLIED: waits for Ameya's yes.
--  1. Portal Terms and Privacy: existing 0117 mechanism kept; draft text seeded (marked Draft, legal review pending); acceptance (who, when, version) stored and cannot be edited.
--     Draft text from spec J11, marked "Draft, legal review pending". Nothing is emailed.
--  2. Staff KYC: Admin records the person's full name, official email and phone on the KYC record (audited by the existing trigger). The ID proof stays Admin-only (kyc-files bucket rule from 0169).
--  3. A staff user whose access is Pending KYC, Rejected or Suspended cannot decide an approval (money screens are already closed to them by has_tab).

-- 1. portal terms: the existing mechanism (0117: company_settings.portal_terms, md5 version, portal_terms_acceptances with who/when/version, set_portal_terms for Admin) is kept.
--    This only seeds the draft text (spec J11) where none is set yet. It is marked as a draft in the text itself, and Admin edits it in Users and Roles.
update public.company_settings cs set portal_terms =
  'Draft, legal review pending.' || chr(10) || chr(10) || 'Terms of use. This portal is run by the company shown on the page. It lets you see your own bookings, tracking and documents, read only. Your login is personal. Do not share it. We may suspend access if it is misused. Information on the portal is for tracking and does not replace the shipping documents. We may change these terms and will show the new version when you next sign in.' || chr(10) || chr(10) || 'Privacy notice. We keep the details you and your company give us: names, contact details, company and tax numbers, shipment and document records, and records of your sign-ins. We use them to run your shipments, to invoice, to meet legal duties, and to keep the portal secure. We do not sell your data. We share it only with the parties a shipment needs, such as carriers, agents, customs brokers and authorities, and with service providers that host our systems. We keep records for the time the law requires. You can ask us to see, correct or delete your details, subject to those legal duties, by writing to the contact address shown on the portal.'
 where cs.portal_terms is null and cs.tenant_id in (select id from public.tenants where name ilike 'rks%');

-- 2. KYC contact details recorded by Admin
alter table public.employee_kyc add column if not exists contact_name text, add column if not exists contact_email text, add column if not exists contact_phone text;
create or replace function public.admin_set_kyc_contact(p_user uuid, p_name text, p_email text, p_phone text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can record KYC details.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = v_ten) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, p_user) on conflict (tenant_id, user_id) do nothing;
  update public.employee_kyc set contact_name = nullif(trim(p_name), ''), contact_email = nullif(trim(p_email), ''), contact_phone = nullif(trim(p_phone), '') where tenant_id = v_ten and user_id = p_user;
end $$;
revoke all on function public.admin_set_kyc_contact(uuid, text, text, text) from public, anon;
grant execute on function public.admin_set_kyc_contact(uuid, text, text, text) to authenticated;

-- 3. no approving while KYC is incomplete (the 0222 rules, plus this gate)
create or replace function public.guard_approval_decision() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_self boolean; v_status text;
begin
  if old.status = 'Pending' and new.status in ('Approved', 'Rejected') then
    if auth.uid() is null then return new; end if;
    if new.status = 'Rejected' and coalesce(trim(new.reject_reason), '') = '' then
      raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation';
    end if;
    select name, status into v_me, v_status from public.profiles where id = auth.uid();
    if public.auth_role() <> 'admin' and v_status in ('Pending KYC', 'Rejected', 'Suspended') then
      raise exception 'Ask Admin to complete your KYC.' using errcode = 'insufficient_privilege';
    end if;
    v_self := lower(trim(coalesce(v_me, ''))) = lower(trim(old.requested_by));
    if v_self and new.status = 'Rejected' then
      new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now()); return new;
    end if;
    if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide an approval.' using errcode = 'insufficient_privilege'; end if;
    if (v_self or (old.requested_by_user is not null and old.requested_by_user = auth.uid()))
       and not (public.auth_role() = 'admin' and old.entity_type not in ('agent_charges', 'soa_reopen', 'soa_no_carry')) then
      raise exception 'You cannot decide your own request.' using errcode = 'restrict_violation';
    end if;
    new.decided_by := v_me; new.decided_at := coalesce(new.decided_at, now());
  end if;
  return new;
end $$;

-- 4. Admin can upload an ID proof for a staff member (own-upload rule from 0169 stays). Reading stays Admin-only.
drop policy if exists "kyc files upload admin" on storage.objects;
create policy "kyc files upload admin" on storage.objects for insert
  with check (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.auth_role()) = 'admin');
create or replace function public.admin_kyc_overview() returns table(user_id uuid, contact_name text, contact_email text, contact_phone text, has_id_proof boolean, complete boolean)
language sql stable security definer set search_path to 'public' as $$
  select k.user_id, k.contact_name, k.contact_email, k.contact_phone,
         exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot in ('ID_PROOF','PAN','AADHAAR')),
         (k.contact_name is not null and k.contact_email is not null and k.contact_phone is not null
          and exists (select 1 from public.employee_kyc_files f where f.kyc_id = k.id and f.slot in ('ID_PROOF','PAN','AADHAAR')))
  from public.employee_kyc k where k.tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin';
$$;
revoke all on function public.admin_kyc_overview() from public, anon;
grant execute on function public.admin_kyc_overview() to authenticated;

-- the upload goes through two Admin-only functions, so no table insert policy is opened
create or replace function public.admin_kyc_upload_path(p_user uuid, p_name text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can add an ID proof.' using errcode = 'insufficient_privilege'; end if;
  return public.auth_tenant_id()::text || '/' || p_user::text || '/ID_PROOF-' || extract(epoch from now())::bigint || '-' || regexp_replace(coalesce(p_name, 'file'), '[^A-Za-z0-9._-]', '_', 'g');
end $$;
create or replace function public.admin_add_kyc_file(p_user uuid, p_path text, p_name text, p_type text, p_size bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_kyc uuid;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can add an ID proof.' using errcode = 'insufficient_privilege'; end if;
  if p_path not like v_ten::text || '/' || p_user::text || '/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  insert into public.employee_kyc (tenant_id, user_id) values (v_ten, p_user) on conflict (tenant_id, user_id) do nothing;
  select id into v_kyc from public.employee_kyc where tenant_id = v_ten and user_id = p_user;
  insert into public.employee_kyc_files (tenant_id, kyc_id, user_id, slot, version, file_name, content_type, size_bytes, storage_path)
  values (v_ten, v_kyc, p_user, 'ID_PROOF', coalesce((select max(version) from public.employee_kyc_files where kyc_id = v_kyc and slot = 'ID_PROOF'), 0) + 1, p_name, p_type, p_size, p_path);
end $$;
revoke all on function public.admin_kyc_upload_path(uuid, text), public.admin_add_kyc_file(uuid, text, text, text, bigint) from public, anon;
grant execute on function public.admin_kyc_upload_path(uuid, text), public.admin_add_kyc_file(uuid, text, text, text, bigint) to authenticated;

-- 5. Profit per booking in USD and INR (J7). Admin only. INR uses the ex_rate on each invoice line; a foreign-currency line with no rate (ex_rate <= 1) is left out of the INR figure and counted as "no rate".
create or replace function public.profit_by_shipment() returns table(
  ff_shipment_id uuid, ref text, customer text,
  sell_usd numeric, sell_inr_total numeric, sell_usd_no_rate integer,
  cost_usd numeric, cost_inr_total numeric, cost_usd_no_rate integer)
language sql stable security definer set search_path to 'public' as $$
  with sell as (
    select i.ff_shipment_id as fid,
      sum(case when l.currency = 'USD' then s.sgn * l.qty * l.rate else 0 end) as usd,
      sum(case when l.currency = 'INR' then s.sgn * l.qty * l.rate
               when l.ex_rate > 1 then s.sgn * l.qty * l.rate * l.ex_rate else 0 end) as inr,
      count(*) filter (where l.currency <> 'INR' and l.ex_rate <= 1)::int as nr
    from public.invoices i
    join public.invoice_lines l on l.invoice_id = i.id
    cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) s
    where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null and i.ff_shipment_id is not null
      and coalesce(i.status, '') not in ('Cancelled', 'Void') and s.sgn <> 0
    group by i.ff_shipment_id),
  cost as (
    select b.ff_shipment_id as fid,
      sum(case when b.currency = 'USD' then b.amount else 0 end) as usd,
      sum(case when b.currency = 'INR' then b.amount else b.amount_inr end) as inr,
      0 as nr
    from public.vendor_bills b
    where b.tenant_id = public.auth_tenant_id() and b.status <> 'Rejected'
    group by b.ff_shipment_id)
  select f.id, f.ref, f.customer_name,
         coalesce(s.usd, 0), coalesce(s.inr, 0), coalesce(s.nr, 0),
         coalesce(c.usd, 0), coalesce(c.inr, 0), coalesce(c.nr, 0)
  from public.ff_shipments f
  left join sell s on s.fid = f.id left join cost c on c.fid = f.id
  where public.auth_role() = 'admin' and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test
    and (s.fid is not null or c.fid is not null)
  order by f.ref;
$$;
revoke all on function public.profit_by_shipment() from public, anon;
grant execute on function public.profit_by_shipment() to authenticated;

-- 6. K18/K19 cleanups
-- (a) the document-fee step blocks when the fee for a charged document is empty (not set, or no amount unless the row says Free)
create or replace function public.document_fee_for(p_doc_type text) returns numeric
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_row public.document_fees%rowtype;
begin
  select * into v_row from public.document_fees where tenant_id = public.auth_tenant_id() and doc_type = p_doc_type;
  if not found then raise exception 'No fee is configured for document type %.', p_doc_type using errcode = 'no_data_found'; end if;
  if v_row.status = 'Test data' then
    raise exception 'The fee for % has not been set yet (it reads "Test Data"), so no invoice can be raised for it.', v_row.label using errcode = 'restrict_violation';
  end if;
  if v_row.status = 'Free' then return 0; end if;
  if v_row.amount is null or v_row.amount <= 0 then
    raise exception 'The fee for % is empty. Set it in Master Data, Document fees, before raising an invoice.', v_row.label using errcode = 'restrict_violation';
  end if;
  return v_row.amount;
end $fn$;

-- (b) Rate cards are Admin only in RKS (a restrictive policy on top of the 0135 policies)
drop policy if exists "rate cards admin only in rks" on public.rate_cards;
create policy "rate cards admin only in rks" on public.rate_cards as restrictive for all to authenticated
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() = 'admin') with check (not public.is_rks_tenant(tenant_id) or public.auth_role() = 'admin');

-- Legacy parties.legacy_username / legacy_password: still in the table, no longer shown or read by the app. LIST FOR A LATER DROP (do not drop now).
