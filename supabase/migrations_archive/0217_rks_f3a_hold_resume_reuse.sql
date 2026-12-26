-- 0217: F3a booking hold, resume, reuse and booking rules (brief RKS_F3_BOOKING_CHANGES). NOT APPLIED: waits for Ameya's yes.
--  1. Bookings can no longer be deleted (delete_ff_booking refuses); Bin purge stays Admin-only. Old 'booking_delete' approvals stay readable.
--  2. Hold: any internal role may hold, with a required reason. A held booking is frozen: no step tick, no new invoice (triggers).
--  3. Resume: staff request (approval 'booking_resume'), Admin approves or resumes directly.
--  4. Reuse of a held booking: staff request new details (approval 'booking_reuse'); Admin approves; same number, lifecycle reset (ticks are
--     un-ticked, never deleted), snapshot in ff_reuse_history; refused when the booking has an invoice, a credit note or an approved vendor bill.
--  5. Booking rules (RKS): POL <> POD, Import ends at an Indian port, Export starts at one, sales owner required, test party makes a test booking.

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete',
  'booking_resume','booking_reuse','agent_charges','soa_reopen','soa_no_carry','invoice_note','detention_waiver_early','do_release']));

alter table public.ff_shipments add column if not exists reused_at timestamptz;

create table if not exists public.ff_reuse_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id),
  old_values jsonb not null,
  new_values jsonb not null,
  reason text,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz not null default now()
);
alter table public.ff_reuse_history enable row level security;
drop policy if exists "read reuse history" on public.ff_reuse_history;
create policy "read reuse history" on public.ff_reuse_history for select using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()));

-- 1. no delete
create or replace function public.delete_ff_booking(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  raise exception 'A booking cannot be deleted. Put it on hold, or cancel it.' using errcode = 'restrict_violation';
end $$;

-- 2. hold by any internal role; releasing a hold is Resume (request, or Admin directly)
create or replace function public.set_ff_flag(p_id uuid, p_flag text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_open text;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot change a booking flag.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_flag in ('hold', 'cancel') and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_flag in ('cancel', 'uncancel') and public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can cancel a booking.' using errcode = 'insufficient_privilege'; end if;
  if p_flag = 'unhold' and public.auth_role() <> 'admin' then raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.ff_flag', '1', true);
  if p_flag = 'hold' then
    update public.ff_shipments set on_hold = true, hold_reason = trim(p_reason) where id = p_id;
  elsif p_flag = 'unhold' then
    update public.ff_shipments set on_hold = false, hold_reason = null where id = p_id;
  elsif p_flag = 'cancel' then
    select string_agg(coalesce(i.erp_ref, i.invoice_no, i.id::text), ', ') into v_open from public.invoices i
     where i.ff_shipment_id = p_id and i.deleted_at is null and i.doc_kind <> 'Credit Note' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Credited') and i.paid_at is null;
    if v_open is not null then raise exception 'Open invoices must be credited or cancelled first: %.', v_open using errcode = 'restrict_violation'; end if;
    update public.ff_shipments set workflow_status = 'Cancelled', cancelled_reason = trim(p_reason), cancelled_at = now() where id = p_id;
  elsif p_flag = 'uncancel' then
    raise exception 'A cancelled booking can never be reopened or reused, and its number is never used again.' using errcode = 'restrict_violation';
  else raise exception 'Unknown flag.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.ff_flag', '', true);
end $$;

-- frozen while held
create or replace function public.guard_held_tick() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.ff_shipments f where f.id = new.ff_shipment_id and f.on_hold) then
    raise exception 'This booking is on hold. Resume it before ticking a step.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_held_tick on public.ff_lifecycle_ticks;
create trigger aa_guard_held_tick before insert on public.ff_lifecycle_ticks for each row execute function public.guard_held_tick();

create or replace function public.guard_held_invoice() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.ff_shipment_id is not null and exists (select 1 from public.ff_shipments f where f.id = new.ff_shipment_id and f.on_hold) then
    raise exception 'This booking is on hold. Resume it before raising an invoice.' using errcode = 'restrict_violation';
  end if;
  if new.ff_shipment_id is not null and exists (select 1 from public.ff_shipments f where f.id = new.ff_shipment_id and f.is_test) then new.is_test := true; end if;
  return new;
end $$;
drop trigger if exists aa_guard_held_invoice on public.invoices;
create trigger aa_guard_held_invoice before insert on public.invoices for each row execute function public.guard_held_invoice();

-- 3. resume
create or replace function public.request_booking_resume(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not s.on_hold then raise exception 'This booking is not on hold.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_resume' and a.entity_id = p_id::text and a.status = 'Pending') then raise exception 'A resume request is already waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_resume', p_id::text, s.ref, 'Resume booking ' || s.ref || coalesce(': ' || nullif(trim(p_note), ''), ''), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('note', p_note, 'held_for', s.hold_reason));
end $$;

create or replace function public.approve_booking_resume(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a resume.' using errcode = 'insufficient_privilege'; end if;
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_resume' and status = 'Pending' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set on_hold = false, hold_reason = null where id = a.entity_id::uuid;
  perform set_config('app.ff_flag', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;

-- 4. reuse
create or replace function public.request_booking_reuse(p_id uuid, p_new jsonb, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_old jsonb;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.workflow_status = 'Cancelled' then raise exception 'A cancelled booking can never be reused.' using errcode = 'restrict_violation'; end if;
  if not s.on_hold then raise exception 'Only a booking on hold can be reused.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma')
     or exists (select 1 from public.vendor_bills v where v.ff_shipment_id = p_id and coalesce(v.status, '') ilike 'approved%') then
    raise exception 'This booking has an invoice, a credit note or an approved vendor bill, so it cannot be reused.' using errcode = 'restrict_violation';
  end if;
  v_old := jsonb_build_object('customer_name', s.customer_name, 'origin', s.origin, 'destination', s.destination, 'mode', s.mode, 'booking_type', s.booking_type, 'number_of_containers', s.number_of_containers);
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_reuse', p_id::text, s.ref, 'Reuse booking ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending',
          jsonb_build_object('old', v_old, 'new', p_new, 'reason', trim(p_reason)));
end $$;

create or replace function public.approve_booking_reuse(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; s public.ff_shipments%rowtype; n jsonb; v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a reuse.' using errcode = 'insufficient_privilege'; end if;
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_reuse' and status = 'Pending' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  select * into s from public.ff_shipments where id = a.entity_id::uuid;
  if not s.on_hold then raise exception 'Only a booking on hold can be reused.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma') then
    raise exception 'This booking now has an invoice, so it cannot be reused.' using errcode = 'restrict_violation';
  end if;
  n := a.payload -> 'new';
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by, approved_by_name)
  values (s.tenant_id, s.id, a.payload -> 'old', n, a.payload ->> 'reason', auth.uid(), coalesce(v_me, 'Admin'));
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set
    customer_name = coalesce(nullif(n ->> 'customer_name', ''), customer_name), origin = coalesce(nullif(n ->> 'origin', ''), origin),
    destination = coalesce(nullif(n ->> 'destination', ''), destination), mode = coalesce(nullif(n ->> 'mode', ''), mode),
    booking_type = coalesce(nullif(n ->> 'booking_type', ''), booking_type), number_of_containers = coalesce(nullif(n ->> 'number_of_containers', '')::int, number_of_containers),
    on_hold = false, hold_reason = null, reused_at = now()
   where id = s.id;
  perform set_config('app.ff_flag', '', true);
  -- lifecycle back to step 1: ticks are un-ticked, never deleted
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Admin'), untick_reason = 'Booking reused'
   where ff_shipment_id = s.id and unticked_at is null;
  perform public.ff_recompute_lifecycle(s.id);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;

-- 5. booking rules on RKS bookings
create or replace function public.guard_booking_rules() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_in_o boolean; v_in_d boolean;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' or new.origin is distinct from old.origin or new.destination is distinct from old.destination or new.origin_port_id is distinct from old.origin_port_id or new.destination_port_id is distinct from old.destination_port_id or new.booking_type is distinct from old.booking_type then
    if lower(trim(coalesce(new.origin, ''))) <> '' and lower(trim(coalesce(new.origin, ''))) = lower(trim(coalesce(new.destination, ''))) then
      raise exception 'The loading port and the destination cannot be the same.' using errcode = 'restrict_violation';
    end if;
    if new.origin_port_id is not null and new.destination_port_id is not null and new.origin_port_id = new.destination_port_id then
      raise exception 'The loading port and the destination cannot be the same.' using errcode = 'restrict_violation';
    end if;
    select (p.country ~* '^(india|in|ind)$') into v_in_o from public.sea_ports p where p.id = new.origin_port_id;
    select (p.country ~* '^(india|in|ind)$') into v_in_d from public.sea_ports p where p.id = new.destination_port_id;
    if new.booking_type = 'Import' and v_in_d is false then raise exception 'An Import must end at an Indian port.' using errcode = 'restrict_violation'; end if;
    if new.booking_type = 'Export' and v_in_o is false then raise exception 'An Export must start at an Indian port.' using errcode = 'restrict_violation'; end if;
  end if;
  if tg_op = 'INSERT' and new.sales_owner_id is null and auth.uid() is not null then
    raise exception 'Choose the sales owner.' using errcode = 'restrict_violation';
  end if;
  if new.booking_party_id is not null and exists (select 1 from public.parties pp where pp.id::text = new.booking_party_id::text and pp.is_test) then new.is_test := true; end if;
  return new;
end $$;
drop trigger if exists aa_guard_booking_rules on public.ff_shipments;
create trigger aa_guard_booking_rules before insert or update on public.ff_shipments for each row execute function public.guard_booking_rules();

revoke all on function public.request_booking_resume(uuid, text), public.approve_booking_resume(uuid), public.request_booking_reuse(uuid, jsonb, text), public.approve_booking_reuse(uuid) from public, anon;
grant execute on function public.request_booking_resume(uuid, text), public.approve_booking_resume(uuid), public.request_booking_reuse(uuid, jsonb, text), public.approve_booking_reuse(uuid) to authenticated;

-- 6. credit limit (amount and days) per customer, shown beside the overdue warning on New booking; the warning is logged
alter table public.parties add column if not exists credit_limit_amount numeric(14,2), add column if not exists credit_limit_days integer;

create or replace function public.customer_overdue(p_party uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('count', count(i.id), 'amount', coalesce(sum(public._invoice_balance(i.id) + public._note_adjust(i.id)), 0), 'invoices', coalesce(string_agg(coalesce(i.erp_ref, i.invoice_no), ', '), ''),
         'credit_limit', (select p.credit_limit_amount from public.parties p where p.id = p_party), 'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party))
    from public.invoices i
   where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.doc_kind = 'Tax Invoice'
     and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')
     and public._invoice_balance(i.id) + public._note_adjust(i.id) > 0.005
     and i.due_date is not null and i.due_date < (now() at time zone 'Asia/Kolkata')::date
$$;

create or replace function public.log_overdue_warning(p_party uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  perform public.audit_event('OVERDUE_WARNING', 'parties', p_party, public.customer_overdue(p_party));
end $$;
revoke all on function public.log_overdue_warning(uuid) from public, anon;
grant execute on function public.log_overdue_warning(uuid) to authenticated;
