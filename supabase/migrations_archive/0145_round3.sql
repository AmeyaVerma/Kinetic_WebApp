-- Round 3 (docs/briefs/ROUND3.md). One batch; sections are added item by item.

------------------------------------------------------------ #1 REQ-037/150
-- The app uploads RKS shipment documents to an `ff-documents` bucket and records
-- them in `ff_documents`. Migration 0009 was never applied, so neither exists and
-- every upload fails. Create both, private, company-scoped, staff writers only,
-- with the same 10 MB / PDF JPG PNG XLSX limit as the other buckets.

create table if not exists public.ff_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  doc_type text not null,
  status text not null default 'pending',
  storage_path text,
  uploaded_by text,
  uploaded_at timestamptz
);
create index if not exists ff_documents_shipment_idx on public.ff_documents (ff_shipment_id);
alter table public.ff_documents enable row level security;

drop policy if exists "read ff_documents" on public.ff_documents;
create policy "read ff_documents" on public.ff_documents for select
  using (tenant_id = public.auth_tenant_id() and public.can_read_ff());

drop policy if exists "write ff_documents" on public.ff_documents;
create policy "write ff_documents" on public.ff_documents for all
  using (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.can_write_documents()))
  with check (tenant_id = public.auth_tenant_id() and (public.can_write_ff() or public.can_write_documents()));

drop trigger if exists ff_documents_audit on public.ff_documents;
create trigger ff_documents_audit
  after insert or update or delete on public.ff_documents
  for each row execute function public.audit_row_change();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ff-documents', 'ff-documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types,
  public = false;

-- path is {ff_shipment id}/{doc type}/{file}
drop policy if exists "ff-documents read" on storage.objects;
create policy "ff-documents read" on storage.objects for select
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and public.can_read_ff());

drop policy if exists "ff-documents insert" on storage.objects;
create policy "ff-documents insert" on storage.objects for insert
  with check (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));

drop policy if exists "ff-documents update" on storage.objects;
create policy "ff-documents update" on storage.objects for update
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));

drop policy if exists "ff-documents delete" on storage.objects;
create policy "ff-documents delete" on storage.objects for delete
  using (bucket_id = 'ff-documents'
    and exists (select 1 from public.ff_shipments s
                where s.id::text = (storage.foldername(objects.name))[1] and s.tenant_id = public.auth_tenant_id())
    and (public.can_write_ff() or public.can_write_documents()));

------------------------------------------------------------ #6 REQ-055
-- Option lists that were typed into the code now live in one table, seeded with
-- today's values. Staff read them; only an Admin changes them. The app keeps the
-- same values as a fallback so a screen never opens with an empty dropdown.
create table if not exists public.option_lists (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  list_key text not null,
  value text not null,
  label text not null,
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, list_key, value)
);
alter table public.option_lists enable row level security;

drop policy if exists "read option_lists" on public.option_lists;
create policy "read option_lists" on public.option_lists for select
  using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop policy if exists "admin writes option_lists" on public.option_lists;
create policy "admin writes option_lists" on public.option_lists for all
  using (tenant_id = public.auth_tenant_id() and public.is_admin())
  with check (tenant_id = public.auth_tenant_id() and public.is_admin());

drop trigger if exists option_lists_audit on public.option_lists;
create trigger option_lists_audit
  after insert or update or delete on public.option_lists
  for each row execute function public.audit_row_change();

insert into public.option_lists (tenant_id, list_key, value, label, sort)
select t.id, s.list_key, s.value, s.label, s.sort
from public.tenants t
cross join (values
  ('mnr_damage_codes', 'DT', 'Dent', 1),
  ('mnr_damage_codes', 'CU', 'Cut / puncture', 2),
  ('mnr_damage_codes', 'BR', 'Broken component', 3),
  ('mnr_damage_codes', 'CO', 'Corrosion', 4),
  ('mnr_damage_codes', 'BW', 'Bowed / warped', 5),
  ('mnr_damage_codes', 'GC', 'Gasket / seal damage', 6),
  ('mnr_panels', 'Front panel', 'Front panel', 1),
  ('mnr_panels', 'Rear panel', 'Rear panel', 2),
  ('mnr_panels', 'Left side', 'Left side', 3),
  ('mnr_panels', 'Right side', 'Right side', 4),
  ('mnr_panels', 'Roof', 'Roof', 5),
  ('mnr_panels', 'Floor', 'Floor', 6),
  ('mnr_panels', 'Doors', 'Doors', 7),
  ('mnr_panels', 'Corner castings', 'Corner castings', 8),
  ('leave_types', 'Casual', 'Casual', 1),
  ('leave_types', 'Sick', 'Sick', 2),
  ('leave_types', 'Earned', 'Earned', 3),
  ('leave_types', 'Loss of Pay', 'Loss of Pay', 4),
  ('quotation_modes', 'Sea FCL', 'Sea FCL', 1),
  ('quotation_modes', 'Sea LCL', 'Sea LCL', 2),
  ('quotation_modes', 'Air', 'Air', 3),
  ('quotation_modes', 'Road', 'Road', 4),
  ('quotation_modes', 'Multimodal', 'Multimodal', 5),
  ('vendor_roles', 'Carrier', 'Carrier', 1),
  ('vendor_roles', 'Customs', 'Customs', 2),
  ('vendor_roles', 'Trucking', 'Trucking', 3),
  ('vendor_roles', 'Warehousing', 'Warehousing', 4),
  ('vendor_roles', 'Insurance', 'Insurance', 5)
) as s(list_key, value, label, sort)
on conflict (tenant_id, list_key, value) do nothing;

------------------------------------------------------------ #7 REQ-048
-- Automatic credit hold. A new booking or freight shipment for a customer whose
-- unpaid invoices already exceed their credit limit (or a cash-in-advance customer
-- with anything unpaid) is saved On hold with a credit-hold approval. Admin or an
-- Approver releases it with a reason; the person who raised it cannot.

create or replace function public.credit_position(p_party uuid, p_tenant uuid)
returns table (over_limit boolean, limit_inr numeric, used_inr numeric)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare ca record; v_used numeric := 0; v_limit numeric; v_rate numeric;
begin
  over_limit := false; limit_inr := null; used_inr := 0;
  if p_party is null or p_tenant is null then return next; return; end if;
  select a.credit_limit, a.credit_currency, coalesce(a.cash_in_advance_only, false) as cia into ca
    from public.customer_accounts a where a.party_id = p_party and a.tenant_id = p_tenant limit 1;
  if not found then return next; return; end if;
  select coalesce(sum(i.total_inr), 0) into v_used from public.invoices i
   where i.party_id = p_party and i.tenant_id = p_tenant and i.paid_at is null
     and coalesce(i.status, '') <> 'Cancelled' and not i.is_test;
  used_inr := v_used;
  if ca.credit_limit is not null then
    if coalesce(ca.credit_currency, 'INR') = 'INR' then v_limit := ca.credit_limit;
    else
      select r.rate_inr into v_rate from public.fx_rates r
       where r.tenant_id = p_tenant and r.currency = ca.credit_currency and r.rate_date <= current_date
       order by r.rate_date desc limit 1;
      v_limit := case when v_rate is null then null else ca.credit_limit * v_rate end;
    end if;
    limit_inr := v_limit;
  end if;
  over_limit := (ca.cia and v_used > 0) or (v_limit is not null and v_used > v_limit);
  return next;
end $fn$;
revoke all on function public.credit_position(uuid, uuid) from public, anon, authenticated;

create or replace function public.auto_credit_hold_before() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare cp record;
begin
  if coalesce(new.is_test, false) then return new; end if;
  -- a shipment already held by the sell-limit rule keeps that hold and its own approval
  if tg_table_name = 'ff_shipments' and coalesce(new.credit_hold, false) then return new; end if;
  select * into cp from public.credit_position(new.booking_party_id, new.tenant_id);
  if not coalesce(cp.over_limit, false) then return new; end if;
  if tg_table_name = 'bookings' then
    new.workflow_status := 'Hold';
  else
    new.credit_hold := true;
    new.workflow_status := 'On Hold';
  end if;
  perform set_config('app.credit_hold_new', new.id::text, true);
  return new;
end $fn$;

create or replace function public.auto_credit_hold_after() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare cp record; v_me text; v_ref text;
begin
  if coalesce(current_setting('app.credit_hold_new', true), '') <> new.id::text then return new; end if;
  perform set_config('app.credit_hold_new', '', true);
  select * into cp from public.credit_position(new.booking_party_id, new.tenant_id);
  select name into v_me from public.profiles where id = auth.uid();
  v_ref := case when tg_table_name = 'bookings' then new.booking_ref else new.ref end;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (new.tenant_id, 'credit_hold', new.id::text, case when tg_table_name = 'bookings' then new.id else null end, v_ref,
          'Credit hold ' || v_ref || ': unpaid INR ' || round(coalesce(cp.used_inr, 0)) || case when cp.limit_inr is null then ' on a cash-in-advance account' else ' is over the limit of INR ' || round(cp.limit_inr) end,
          coalesce(v_me, 'System (credit gate)'), 'Pending',
          jsonb_build_object('creditHoldTable', tg_table_name, 'creditHoldId', new.id, 'unpaidInr', round(coalesce(cp.used_inr, 0)), 'limitInr', round(cp.limit_inr)));
  return new;
end $fn$;

drop trigger if exists zz_credit_hold_before on public.bookings;
create trigger zz_credit_hold_before before insert on public.bookings for each row execute function public.auto_credit_hold_before();
drop trigger if exists zz_credit_hold_after on public.bookings;
create trigger zz_credit_hold_after after insert on public.bookings for each row execute function public.auto_credit_hold_after();
drop trigger if exists zz_credit_hold_before on public.ff_shipments;
create trigger zz_credit_hold_before before insert on public.ff_shipments for each row execute function public.auto_credit_hold_before();
drop trigger if exists zz_credit_hold_after on public.ff_shipments;
create trigger zz_credit_hold_after after insert on public.ff_shipments for each row execute function public.auto_credit_hold_after();

create or replace function public.decide_credit_hold(p_approval uuid, p_approve boolean, p_reason text)
returns void language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text; v_tbl text; v_id uuid;
begin
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() and entity_type = 'credit_hold';
  if not found then raise exception 'That credit hold does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That credit hold has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_approver() then raise exception 'Only an Admin or an Approver can release a credit hold.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  v_tbl := a.payload ->> 'creditHoldTable'; v_id := (a.payload ->> 'creditHoldId')::uuid;
  if p_approve then
    if v_tbl = 'bookings' then update public.bookings set workflow_status = 'Booked' where id = v_id and tenant_id = a.tenant_id;
    elsif v_tbl = 'ff_shipments' then update public.ff_shipments set credit_hold = false, workflow_status = 'Booked' where id = v_id and tenant_id = a.tenant_id;
    else raise exception 'That hold is not one the system placed.' using errcode = 'restrict_violation'; end if;
  end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end,
         payload = case when p_approve then payload || jsonb_build_object('releaseReason', p_reason) else payload end
   where id = a.id;
end $fn$;
revoke all on function public.decide_credit_hold(uuid, boolean, text) from public, anon;
grant execute on function public.decide_credit_hold(uuid, boolean, text) to authenticated;

------------------------------------------------------------ #9 REQ-156
-- RKS discount approval: a shipment's sell price cannot be lowered more than the
-- allowed share below the quoted price without an approval.
alter table public.company_settings add column if not exists discount_approval_pct numeric not null default 5;
alter table public.ff_shipments add column if not exists quoted_sell numeric;

create or replace function public.stamp_quoted_sell() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if new.converted_ff is not null and old.converted_ff is distinct from new.converted_ff then
    update public.ff_shipments set quoted_sell = (select coalesce(sum(amount), 0) from public.quotation_lines where quotation_id = new.id and kind = 'sell')
     where id = new.converted_ff and tenant_id = new.tenant_id;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_stamp_quoted_sell on public.quotations;
create trigger zz_stamp_quoted_sell after update on public.quotations for each row execute function public.stamp_quoted_sell();

create or replace function public.guard_discount() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare pct numeric;
begin
  if new.sell_amount is not distinct from old.sell_amount then return new; end if;
  if coalesce(current_setting('app.discount_apply', true), '') = '1' then return new; end if;
  if new.quoted_sell is null or new.sell_amount >= new.quoted_sell or new.sell_amount >= old.sell_amount then return new; end if;
  select coalesce(max(discount_approval_pct), 5) into pct from public.company_settings where tenant_id = new.tenant_id;
  if new.sell_amount < new.quoted_sell * (1 - pct / 100) then
    raise exception 'A sell price more than % percent below the quoted price needs approval. Use "Request a discount".', pct using errcode = 'restrict_violation';
  end if;
  return new;
end $fn$;
drop trigger if exists zz_guard_discount on public.ff_shipments;
create trigger zz_guard_discount before update of sell_amount on public.ff_shipments for each row execute function public.guard_discount();

create or replace function public.request_discount(p_ff uuid, p_new numeric, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare s public.ff_shipments%rowtype; pct numeric; v_me text;
begin
  if not public.can_write_ff() then raise exception 'You cannot change a shipment price.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That shipment does not exist.' using errcode = 'no_data_found'; end if;
  if p_new is null or p_new < 0 then raise exception 'Enter the new sell price.' using errcode = 'restrict_violation'; end if;
  if s.quoted_sell is null then raise exception 'This shipment has no quoted price to compare with.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(discount_approval_pct), 5) into pct from public.company_settings where tenant_id = s.tenant_id;
  select name into v_me from public.profiles where id = auth.uid();
  if p_new >= s.quoted_sell * (1 - pct / 100) then
    perform set_config('app.discount_apply', '1', true);
    update public.ff_shipments set sell_amount = p_new where id = s.id;
    perform set_config('app.discount_apply', '', true);
    return 'applied';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required for a discount of more than % percent.', pct using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'discount' and entity_id = s.id::text and status = 'Pending') then
    raise exception 'A discount for this shipment is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'discount', s.id::text, s.ref,
          'Discount on ' || s.ref || ': sell ' || s.sell_amount || ' to ' || p_new || ' against a quote of ' || s.quoted_sell || ' (' || round((1 - p_new / nullif(s.quoted_sell, 0)) * 100, 1) || '% below)',
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('discountFfId', s.id, 'newSell', p_new, 'oldSell', s.sell_amount, 'quotedSell', s.quoted_sell, 'reason', p_reason));
  return 'requested';
end $fn$;
revoke all on function public.request_discount(uuid, numeric, text) from public, anon;
grant execute on function public.request_discount(uuid, numeric, text) to authenticated;

create or replace function public.decide_discount(p_approval uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() and entity_type = 'discount';
  if not found then raise exception 'That discount request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_approver() then raise exception 'Only an Admin or an Approver can decide a discount.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  if p_approve then
    perform set_config('app.discount_apply', '1', true);
    update public.ff_shipments set sell_amount = (a.payload ->> 'newSell')::numeric where id = (a.payload ->> 'discountFfId')::uuid and tenant_id = a.tenant_id;
    perform set_config('app.discount_apply', '', true);
  end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end where id = a.id;
end $fn$;
revoke all on function public.decide_discount(uuid, boolean, text) from public, anon;
grant execute on function public.decide_discount(uuid, boolean, text) to authenticated;

-- Invoice release: an invoice record for a customer on credit hold is not published
-- to the portal until an Admin or Approver releases it.
alter table public.invoices add column if not exists release_approved_by text;

create or replace function public.publish_invoice(p_invoice uuid)
returns void language plpgsql security definer set search_path to 'public' as $fn$
declare v_doc uuid; inv record; cp record;
begin
  if not public.is_staff_writer() then
    raise exception 'Only staff can publish an invoice.' using errcode = 'insufficient_privilege';
  end if;
  select party_id, tenant_id, release_approved_by into inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.release_approved_by is null then
    select * into cp from public.credit_position(inv.party_id, inv.tenant_id);
    if coalesce(cp.over_limit, false) then
      raise exception 'This customer is on credit hold. Request release approval before publishing this invoice.' using errcode = 'restrict_violation';
    end if;
  end if;
  update public.invoices set published_to_portal = true where id = p_invoice returning document_request_id into v_doc;
  if v_doc is not null then
    update public.document_requests set status = 'Invoice sent' where id = v_doc and status = 'Approved';
  end if;
end $fn$;

create or replace function public.request_invoice_release(p_invoice uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare inv record; v_me text;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can ask for this.' using errcode = 'insufficient_privilege'; end if;
  select id, invoice_no, party_name, tenant_id into inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why this invoice should be released.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'invoice_release' and entity_id = inv.id::text and status = 'Pending') then
    raise exception 'A release for this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'invoice_release', inv.id::text, inv.invoice_no,
          'Release invoice ' || inv.invoice_no || ' to ' || coalesce(inv.party_name, 'customer') || ' (customer is on credit hold)',
          coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('invoiceReleaseId', inv.id, 'reason', p_reason));
end $fn$;
revoke all on function public.request_invoice_release(uuid, text) from public, anon;
grant execute on function public.request_invoice_release(uuid, text) to authenticated;

create or replace function public.decide_invoice_release(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text; v_inv uuid; v_doc uuid;
begin
  select * into a from public.approvals where id = p_approval and tenant_id = public.auth_tenant_id() and entity_type = 'invoice_release';
  if not found then raise exception 'That release request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_approver() then raise exception 'Only an Admin or an Approver can release an invoice.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  v_inv := (a.payload ->> 'invoiceReleaseId')::uuid;
  if p_approve then
    update public.invoices set release_approved_by = coalesce(v_me, 'Admin'), published_to_portal = true
     where id = v_inv and tenant_id = a.tenant_id returning document_request_id into v_doc;
    if v_doc is not null then update public.document_requests set status = 'Invoice sent' where id = v_doc and status = 'Approved'; end if;
  end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end,
         payload = case when p_approve then payload || jsonb_build_object('releaseReason', p_reason) else payload end
   where id = a.id;
end $fn$;
revoke all on function public.decide_invoice_release(uuid, boolean, text) from public, anon;
grant execute on function public.decide_invoice_release(uuid, boolean, text) to authenticated;

------------------------------------------------------------ #2 REQ-150
-- Freight booking by mode: multimodal legs, and lanes that point at the port masters.
create table if not exists public.ff_legs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.default_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  seq integer not null,
  mode text not null check (mode in ('Sea', 'Air', 'Road')),
  origin text not null,
  origin_port_id uuid,
  destination text not null,
  destination_port_id uuid,
  carrier text,
  vessel_or_flight text,
  etd date,
  eta date,
  unique (ff_shipment_id, seq)
);
alter table public.ff_legs enable row level security;
drop policy if exists "read ff_legs" on public.ff_legs;
create policy "read ff_legs" on public.ff_legs for select
  using (tenant_id = public.auth_tenant_id() and public.can_read_ff());
drop policy if exists "write ff_legs" on public.ff_legs;
create policy "write ff_legs" on public.ff_legs for all
  using (tenant_id = public.auth_tenant_id() and public.can_write_ff())
  with check (tenant_id = public.auth_tenant_id() and public.can_write_ff());
drop trigger if exists ff_legs_audit on public.ff_legs;
create trigger ff_legs_audit after insert or update or delete on public.ff_legs
  for each row execute function public.audit_row_change();

-- Existing shipments typed their lane as free text. Where the text names exactly one
-- port of the right master (sea ports for sea, air ports for air, ICDs for road),
-- link it; otherwise leave the text as it is and flag the shipment for a person to check.
alter table public.ff_shipments add column if not exists lane_needs_review boolean not null default false;
do $mig$
declare t record; c record;
begin
  for t in select * from (values ('sea_ports', array['Sea FCL', 'Sea LCL', 'Multimodal']), ('air_ports', array['Air']), ('icds', array['Road'])) as v(tbl, modes) loop
    for c in select * from (values ('origin', 'origin_port_id'), ('destination', 'destination_port_id')) as x(txt, idc) loop
      execute format($q$
        update public.ff_shipments f set %2$I = m.pid
          from (select f2.id, (array_agg(p.id))[1] as pid, count(*) as n
                  from public.ff_shipments f2
                  join public.%3$I p on lower(trim(p.name)) = lower(trim(f2.%1$I)) and p.tenant_id = f2.tenant_id
                 where f2.%2$I is null and f2.mode = any(%4$L::text[]) group by f2.id) m
         where f.id = m.id and m.n = 1 $q$, c.txt, c.idc, t.tbl, t.modes);
    end loop;
  end loop;
  update public.ff_shipments set lane_needs_review = true
   where (coalesce(trim(origin), '') <> '' and origin_port_id is null)
      or (coalesce(trim(destination), '') <> '' and destination_port_id is null);
end $mig$;
