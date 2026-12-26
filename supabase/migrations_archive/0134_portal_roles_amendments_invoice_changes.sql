-- Phase 4: portal and staff-side completion.
--   REQ-117  portal logins have a role inside their company: Admin, Booker, Viewer
--   REQ-117  a customer's own Admin can request a new login (lands in Approvals)
--   REQ-130  booking amendment requests from the portal, with history
--   REQ-143  changes to an issued invoice record go through an approval
--   REQ-131  statement of account for a customer / party
--   REQ-040  read state of the bell kept per person on the server

---------------------------------------------------------------- bell reads
create table if not exists public.notification_reads (
  user_id uuid not null default auth.uid(),
  key     text not null,
  read_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.notification_reads enable row level security;
drop policy if exists "own notification reads" on public.notification_reads;
create policy "own notification reads" on public.notification_reads
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

------------------------------------------------------------ portal roles
alter table public.portal_accounts add column if not exists portal_role text not null default 'Admin';
alter table public.portal_accounts drop constraint if exists portal_accounts_portal_role_check;
alter table public.portal_accounts add constraint portal_accounts_portal_role_check check (portal_role in ('Admin','Booker','Viewer'));

create or replace function public.portal_role() returns text
language sql stable security definer set search_path to 'public' as $$
  select pa.portal_role from public.portal_accounts pa where pa.user_id = auth.uid() limit 1
$$;
revoke all on function public.portal_role() from public, anon;
grant execute on function public.portal_role() to authenticated;

-- A Viewer cannot submit anything.
create or replace function public.guard_portal_viewer() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.portal_kind() is not null and public.portal_role() = 'Viewer' then
    raise exception 'Your login is view-only. Ask your company Admin for Booker access to submit this.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke all on function public.guard_portal_viewer() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['booking_requests','document_requests','bl_draft_inputs','customer_uploads','booking_messages','hs_code_requests'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists aa_guard_portal_viewer on public.%I', t);
      execute format('create trigger aa_guard_portal_viewer before insert on public.%I for each row execute function public.guard_portal_viewer()', t);
    end if;
  end loop;
end $$;

-- A company's own Admin asks for a new login; Kinetic's Admin approves it.
create table if not exists public.portal_login_requests (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  party_id     uuid,
  agent_id     uuid,
  requested_by uuid not null default auth.uid(),
  name         text not null check (length(trim(name)) > 0),
  email        text not null check (position('@' in email) > 1),
  portal_role  text not null default 'Booker' check (portal_role in ('Admin','Booker','Viewer')),
  status       text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  approval_id  uuid,
  created_at   timestamptz not null default now()
);
alter table public.portal_login_requests enable row level security;

drop policy if exists "portal admin requests logins" on public.portal_login_requests;
create policy "portal admin requests logins" on public.portal_login_requests
  for insert to authenticated
  with check (
    requested_by = auth.uid() and tenant_id = public.auth_tenant_id()
    and public.portal_role() = 'Admin'
    and ((public.portal_kind() = 'customer' and party_id = public.portal_party_id() and agent_id is null)
      or (public.portal_kind() = 'agent' and agent_id = public.portal_agent_id() and party_id is null))
  );
drop policy if exists "read own company login requests" on public.portal_login_requests;
create policy "read own company login requests" on public.portal_login_requests
  for select to authenticated
  using (tenant_id = public.auth_tenant_id() and (
    public.is_staff()
    or (public.portal_kind() = 'customer' and party_id = public.portal_party_id())
    or (public.portal_kind() = 'agent' and agent_id = public.portal_agent_id())));

create or replace function public.raise_login_request_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_aid uuid;
begin
  select name into v_me from public.profiles where id = new.requested_by;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (new.tenant_id, 'portal_account', new.id::text, new.email,
          'New portal login (' || new.portal_role || ') for ' || new.name || ' <' || new.email || '>',
          coalesce(v_me, 'Portal Admin'), 'Pending',
          jsonb_build_object('loginRequestId', new.id, 'email', new.email, 'name', new.name, 'role', new.portal_role))
  returning id into v_aid;
  update public.portal_login_requests set approval_id = v_aid where id = new.id;
  return new;
end $$;
drop trigger if exists portal_login_requests_approval on public.portal_login_requests;
create trigger portal_login_requests_approval after insert on public.portal_login_requests
for each row execute function public.raise_login_request_approval();
revoke all on function public.raise_login_request_approval() from public, anon, authenticated;

-- Admin or Approver (never the requester) records the decision.
create or replace function public.decide_login_request(p_request uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.portal_login_requests%rowtype; v_me text;
begin
  select * into r from public.portal_login_requests where id = p_request and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if r.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = r.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  if r.requested_by = auth.uid() then raise exception 'You raised this request.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.portal_login_requests set status = case when p_approve then 'Approved' else 'Rejected' end where id = r.id;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end,
         decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = case when p_approve then null else p_reason end
   where id = r.approval_id;
end $$;
revoke all on function public.decide_login_request(uuid, boolean, text) from public, anon;
grant execute on function public.decide_login_request(uuid, boolean, text) to authenticated;

------------------------------------------------------ booking amendments
create table if not exists public.booking_amendments (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  booking_id   uuid not null references public.bookings(id),
  requested_by uuid not null default auth.uid(),
  requested_by_name text,
  status       text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  reason       text not null check (length(trim(reason)) > 0),
  changes      jsonb not null,   -- { field: { from, to } }
  approval_id  uuid,
  decided_by   text,
  decided_at   timestamptz,
  reject_reason text,
  created_at   timestamptz not null default now()
);
alter table public.booking_amendments enable row level security;
drop policy if exists "read booking amendments" on public.booking_amendments;
create policy "read booking amendments" on public.booking_amendments
  for select to authenticated
  using (tenant_id = public.auth_tenant_id() and (public.can_read_nvocc() or public.portal_can_see_booking(booking_id)));
-- no direct writes: requests and decisions go through the functions below

create or replace function public.amendable_booking_fields() returns text[]
language sql immutable as $$
  select array['etd','eta','pol','pod','shipper','consignee','notify_party','commodity','packages','gross_weight_kg','cargo_description','customer_reference']
$$;

create or replace function public.request_booking_amendment(p_booking uuid, p_reason text, p_changes jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare
  b public.bookings%rowtype; k text; v_changes jsonb := '{}'::jsonb; v_cur jsonb; v_me text; v_id uuid; v_aid uuid;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.can_write_nvocc() or (public.portal_kind() is not null and public.portal_can_see_booking(p_booking) and public.portal_role() in ('Admin','Booker'))) then
    raise exception 'You cannot request a change to this booking.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the booking needs to change.' using errcode = 'restrict_violation'; end if;
  v_cur := to_jsonb(b);
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (public.amendable_booking_fields())) then
      raise exception '% cannot be changed by an amendment request.', k using errcode = 'restrict_violation';
    end if;
    if (v_cur -> k) is distinct from (p_changes -> k) and (v_cur ->> k) is distinct from (p_changes ->> k) then
      v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('from', v_cur -> k, 'to', p_changes -> k));
    end if;
  end loop;
  if v_changes = '{}'::jsonb then raise exception 'Nothing is different from the booking as it stands.' using errcode = 'restrict_violation'; end if;

  select name into v_me from public.profiles where id = auth.uid();
  insert into public.booking_amendments (tenant_id, booking_id, requested_by_name, reason, changes)
  values (b.tenant_id, b.id, coalesce(v_me, 'Portal user'), p_reason, v_changes) returning id into v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'amendment_request', v_id::text, b.id, b.booking_ref,
          'Amend booking ' || b.booking_ref || ': ' || p_reason, coalesce(v_me, 'Portal user'), 'Pending',
          jsonb_build_object('bookingAmendmentId', v_id, 'changes', v_changes))
  returning id into v_aid;
  update public.booking_amendments set approval_id = v_aid where id = v_id;
  return v_id;
end $$;
revoke all on function public.request_booking_amendment(uuid, text, jsonb) from public, anon;
grant execute on function public.request_booking_amendment(uuid, text, jsonb) to authenticated;

create or replace function public.decide_booking_amendment(p_amendment uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  a public.booking_amendments%rowtype; v_me text; k text; v jsonb; v_sets text := '';
begin
  select * into a from public.booking_amendments where id = p_amendment and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  if a.requested_by = auth.uid() then raise exception 'You raised this request; somebody else has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();

  if p_approve then
    for k, v in select key, value from jsonb_each(a.changes) loop
      if not (k = any (public.amendable_booking_fields())) then continue; end if;
      v_sets := v_sets || case when v_sets = '' then '' else ', ' end || format('%I = r.%I', k, k);
    end loop;
    if v_sets <> '' then
      -- build a record from the current row with the approved "to" values laid over it
      execute format(
        'update public.bookings b set %s from jsonb_populate_record(null::public.bookings, to_jsonb((select x from public.bookings x where x.id = $1)) || (select jsonb_object_agg(key, value -> ''to'') from jsonb_each($2))) r where b.id = $1',
        v_sets) using a.booking_id, a.changes;
    end if;
  end if;

  update public.booking_amendments set status = case when p_approve then 'Approved' else 'Rejected' end,
         decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = case when p_approve then null else p_reason end
   where id = a.id;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end,
         decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = case when p_approve then null else p_reason end
   where id = a.approval_id;
end $$;
revoke all on function public.decide_booking_amendment(uuid, boolean, text) from public, anon;
grant execute on function public.decide_booking_amendment(uuid, boolean, text) to authenticated;

----------------------------------------------- invoice changes by approval
alter table public.invoices add column if not exists credit_note_ref text;
alter table public.invoices add column if not exists cancel_reason text;
alter table public.invoices add column if not exists cancelled_at timestamptz;

create table if not exists public.invoice_changes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  invoice_id  uuid not null references public.invoices(id),
  kind        text not null check (kind in ('cancel','credit_note','amount')),
  reason      text not null,
  old_values  jsonb not null,
  new_values  jsonb not null,
  requested_by text,
  decided_by  text,
  approval_id uuid,
  created_at  timestamptz not null default now()
);
alter table public.invoice_changes enable row level security;
drop policy if exists "read invoice changes" on public.invoice_changes;
create policy "read invoice changes" on public.invoice_changes
  for select to authenticated using (tenant_id = public.auth_tenant_id() and public.can_read_accounts());

-- An invoice that is published or paid keeps its amount and status unless an
-- approved change is being applied.
create or replace function public.guard_issued_invoice() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if current_setting('app.invoice_change_apply', true) = '1' or auth.uid() is null then return new; end if;
  if (old.published_to_portal or old.paid_at is not null or old.status = 'Paid') and (
       new.total_inr is distinct from old.total_inr or new.subtotal is distinct from old.subtotal
    or new.tax_total is distinct from old.tax_total or new.credit_note_ref is distinct from old.credit_note_ref
    or (new.status = 'Cancelled' and old.status is distinct from 'Cancelled')) then
    raise exception 'This invoice is issued. Changing its amount, cancelling it or adding a credit note needs an approved change request.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists guard_issued_invoice on public.invoices;
create trigger guard_issued_invoice before update on public.invoices for each row execute function public.guard_issued_invoice();
revoke all on function public.guard_issued_invoice() from public, anon, authenticated;

create or replace function public.request_invoice_change(p_invoice uuid, p_kind text, p_reason text, p_new_total numeric default null, p_credit_ref text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_me text; v_aid uuid; v_new jsonb;
begin
  if not public.can_write_accounts() then raise exception 'Only Finance or Admin can request this.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if p_kind not in ('cancel','credit_note','amount') then raise exception 'Unknown change.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'amount' and (p_new_total is null or p_new_total < 0) then raise exception 'Enter the corrected amount.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'credit_note' and coalesce(trim(p_credit_ref), '') = '' then raise exception 'Enter the credit note reference.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals where entity_type = 'credit_note' and entity_id = p_invoice::text and status = 'Pending') then
    raise exception 'A change to this invoice is already waiting for approval.' using errcode = 'restrict_violation';
  end if;
  v_new := case p_kind when 'cancel' then jsonb_build_object('status', 'Cancelled')
                       when 'credit_note' then jsonb_build_object('credit_note_ref', p_credit_ref)
                       else jsonb_build_object('total_inr', p_new_total) end;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (i.tenant_id, 'credit_note', i.id::text, i.booking_id, i.invoice_no,
          initcap(replace(p_kind, '_', ' ')) || ' on ' || i.invoice_no || ': ' || p_reason, coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('kind', p_kind, 'reason', p_reason, 'was', jsonb_build_object('total_inr', i.total_inr, 'status', i.status, 'credit_note_ref', i.credit_note_ref), 'now', v_new))
  returning id into v_aid;
  return v_aid;
end $$;
revoke all on function public.request_invoice_change(uuid, text, text, numeric, text) from public, anon;
grant execute on function public.request_invoice_change(uuid, text, text, numeric, text) to authenticated;

create or replace function public.apply_invoice_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; i public.invoices%rowtype; v_me text; v_kind text; v_new jsonb;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'credit_note' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can approve this.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(a.requested_by) then raise exception 'You raised this request; somebody else has to approve it.' using errcode = 'restrict_violation'; end if;
  select * into i from public.invoices where id = a.entity_id::uuid;
  v_kind := a.payload ->> 'kind'; v_new := a.payload -> 'now';

  perform set_config('app.invoice_change_apply', '1', true);
  if v_kind = 'cancel' then
    update public.invoices set status = 'Cancelled', cancel_reason = a.payload ->> 'reason', cancelled_at = now() where id = i.id;
  elsif v_kind = 'credit_note' then
    update public.invoices set credit_note_ref = v_new ->> 'credit_note_ref' where id = i.id;
  else
    update public.invoices set total_inr = (v_new ->> 'total_inr')::numeric where id = i.id;
  end if;
  perform set_config('app.invoice_change_apply', '', true);

  insert into public.invoice_changes (tenant_id, invoice_id, kind, reason, old_values, new_values, requested_by, decided_by, approval_id)
  values (a.tenant_id, i.id, v_kind, a.payload ->> 'reason', a.payload -> 'was', v_new, a.requested_by, coalesce(v_me, 'Admin'), a.id);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
revoke all on function public.apply_invoice_change(uuid) from public, anon;
grant execute on function public.apply_invoice_change(uuid) to authenticated;

------------------------------------------------------ statement of account
create or replace function public.account_statement(p_party uuid)
returns table (invoice_id uuid, invoice_no text, doc_kind text, invoice_date date, due_date date, currency text,
               total_inr numeric, status text, paid_at timestamptz, paid_amount numeric, has_receipt boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.portal_kind() = 'customer' then
    if p_party is distinct from public.portal_party_id() then return; end if;
  elsif not public.can_read_accounts() then
    return;
  end if;
  return query
    select i.id, i.invoice_no, i.doc_kind, i.invoice_date, i.due_date, i.currency, i.total_inr, i.status, i.paid_at, i.paid_amount,
           (i.receipt_path is not null)
      from public.invoices i
     where i.tenant_id = public.auth_tenant_id() and i.party_id = p_party
       and (public.portal_kind() is null or (i.published_to_portal and coalesce(i.status, '') <> 'Cancelled'))
     order by i.invoice_date desc nulls last, i.invoice_no;
end $$;
revoke all on function public.account_statement(uuid) from public, anon;
grant execute on function public.account_statement(uuid) to authenticated;
