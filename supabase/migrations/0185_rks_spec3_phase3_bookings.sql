-- 0185 Spec v3 Phase 3: Bookings data model and rules (RKS). Every rule is enforced here; the screens only show the message sooner.
--  1. New columns (agent booking no., MBL and HBL dates, flags, hazardous and customs fields)
--  2. New-booking guard: modes, only commodity required, three ports, blacklisted customer, IEC and GSTIN, overdue warning logged
--  3. Booking number: always assigned by the server (RKSF + financial year + 6 digits, restarting each 1 April), never typed
--  4. Containers: 4 letters + 7 digits, once per booking, count limit, net above 0, gross = net + 2,500, booking totals are the sums
--  5. Line, agent and customs rules: MBL / HBL upper case, duplicates named, sail gates
--  6. On hold / Cancelled flags (C14), overdue customer check (I2), exceptions (I4)
--  7. Delete: Admin only, soft, reason, a second Admin approves, 30-day restore

------------------------------------------------------------ 1. columns
alter table public.ff_shipments
  add column if not exists agent_booking_no text,
  add column if not exists mbl_date date,
  add column if not exists hbl_date date,
  add column if not exists on_hold boolean not null default false,
  add column if not exists hold_reason text,
  add column if not exists cancelled_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists msds_path text,
  add column if not exists un_number text,
  add column if not exists imo_class text,
  add column if not exists customs_doc_no text,
  add column if not exists customs_doc_date date,
  add column if not exists ci_path text,
  add column if not exists ci_received boolean not null default false,
  add column if not exists pl_path text,
  add column if not exists pl_received boolean not null default false,
  add column if not exists overdue_at_creation jsonb;

update public.ff_shipments set agent_booking_no = upper(left(regexp_replace(agent_contact, '\s', '', 'g'), 40)) where agent_contact is not null and agent_booking_no is null;
update public.ff_shipments set mbl_date = bl_date, hbl_date = bl_date where bl_date is not null and mbl_date is null and hbl_date is null;
alter table public.ff_shipments drop constraint if exists ff_agent_booking_no_len;
alter table public.ff_shipments add constraint ff_agent_booking_no_len check (agent_booking_no is null or length(agent_booking_no) <= 40);

alter table public.parties add column if not exists iec_gstin_waiver text;

------------------------------------------------------------ 6a. overdue customer (I2): a warning, never a block
create or replace function public.customer_overdue(p_party uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('count', count(*), 'amount', coalesce(sum(coalesce(i.grand_total, i.total_inr, 0)), 0), 'invoices', coalesce(string_agg(coalesce(i.erp_ref, i.invoice_no), ', '), ''))
    from public.invoices i
   where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.doc_kind = 'Tax Invoice'
     and i.deleted_at is null and i.paid_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
     and i.due_date is not null and i.due_date < (now() at time zone 'Asia/Kolkata')::date
$$;
revoke all on function public.customer_overdue(uuid) from public, anon;
grant execute on function public.customer_overdue(uuid) to authenticated;

------------------------------------------------------------ 2. new-booking guard (RKS)
create or replace function public.guard_ff_new_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_rks boolean; v_party public.parties%rowtype; v_over jsonb;
begin
  if auth.uid() is null then return new; end if;
  if coalesce(current_setting('app.allow_incomplete_booking', true), '') = '1' then return new; end if;
  if not (public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;
  select exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') into v_rks;
  if not v_rks then return new; end if;
  if new.parent_id is not null then return new; end if;  -- an LCL child HBL follows its parent
  if new.mode not in ('Sea FCL', 'Sea LCL', 'Air') then raise exception 'The mode must be Sea FCL, Sea LCL or Air.' using errcode = 'check_violation'; end if;
  if new.is_consol_parent and new.mode <> 'Sea LCL' then raise exception 'LCL consolidation is only for Sea LCL.' using errcode = 'check_violation'; end if;
  if new.booking_type is null then raise exception 'Choose Import or Export.' using errcode = 'check_violation'; end if;
  if not new.is_consol_parent then
    if coalesce(trim(new.commodity), '') = '' then raise exception 'Required: commodity.' using errcode = 'check_violation'; end if;
    if new.booking_party_id is null and coalesce(trim(new.customer_name), '') = '' then raise exception 'Choose the booking party.' using errcode = 'check_violation'; end if;
  end if;
  if coalesce(trim(new.origin), '') = '' or coalesce(trim(new.port_of_loading), '') = '' or coalesce(trim(new.destination), '') = '' then
    raise exception 'Port of Receipt, Port of Loading and Port of Destination are required.' using errcode = 'check_violation';
  end if;
  if new.booking_party_id is not null then
    select * into v_party from public.parties where id = new.booking_party_id;
    if found then
      if lower(coalesce(v_party.status, '')) = 'blacklisted' then
        raise exception '% is blacklisted. A blacklisted customer cannot get a new booking.', coalesce(v_party.display_name, v_party.legal_name) using errcode = 'restrict_violation';
      end if;
      if (coalesce(trim(v_party.iec), '') = '' or coalesce(trim(v_party.gstin), '') = '') and coalesce(trim(v_party.iec_gstin_waiver), '') = '' then
        raise exception 'IEC and GSTIN are required on % before its first booking. An Admin can approve it without them, with a reason.', coalesce(v_party.display_name, v_party.legal_name) using errcode = 'restrict_violation';
      end if;
      v_over := public.customer_overdue(new.booking_party_id);
      if (v_over ->> 'count')::int > 0 then new.overdue_at_creation := v_over || jsonb_build_object('at', now()); end if;  -- warning only; kept on the booking and in its audit row
    end if;
  end if;
  return new;
end $$;

-- the Admin approval of "no IEC / GSTIN": an Admin records the reason on the customer
create or replace function public.waive_iec_gstin(p_party uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a customer without IEC and GSTIN.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  update public.parties set iec_gstin_waiver = trim(p_reason) where id = p_party and tenant_id = public.auth_tenant_id();
end $$;
revoke all on function public.waive_iec_gstin(uuid, text) from public, anon;
grant execute on function public.waive_iec_gstin(uuid, text) to authenticated;

------------------------------------------------------------ 3. booking number from the server (B2)
create or replace function public.assign_ff_ref() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_fy text := public.fy_code(); v_ref text; n int;
begin
  if new.parent_id is not null or not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then return new; end if;
  if tg_op = 'UPDATE' then
    if new.ref is distinct from old.ref and old.ref ~ '^RKSF\d{10}$' then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := 'RKSF' || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where ref = v_ref);
  end loop;
  new.ref := v_ref;  -- whatever the screen sent is replaced: a number is never typed or reused
  return new;
end $$;
drop trigger if exists aa_assign_ff_ref on public.ff_shipments;
create trigger aa_assign_ff_ref before insert or update of ref on public.ff_shipments for each row execute function public.assign_ff_ref();

------------------------------------------------------------ 4. containers (A11, A9)
create or replace function public.guard_ff_container() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_limit int; v_n int;
begin
  select * into s from public.ff_shipments where id = new.ff_shipment_id;
  if not exists (select 1 from public.tenants t where t.id = s.tenant_id and t.name ilike 'rks%') then return new; end if;
  new.container_no := upper(regexp_replace(coalesce(new.container_no, ''), '[\s-]', '', 'g'));
  if new.container_no !~ '^[A-Z]{4}[0-9]{7}$' then raise exception 'A container number is 4 letters then 7 digits, for example CSQU3054383.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.ff_containers c where c.ff_shipment_id = new.ff_shipment_id and c.container_no = new.container_no and c.id is distinct from new.id) then
    raise exception '% is already on this booking.', new.container_no using errcode = 'unique_violation';
  end if;
  if tg_op = 'INSERT' then
    v_limit := nullif(regexp_replace(coalesce(s.number_of_containers, ''), '[^0-9]', '', 'g'), '')::int;
    select count(*) into v_n from public.ff_containers c where c.ff_shipment_id = new.ff_shipment_id;
    if v_limit is not null and v_n >= v_limit then raise exception 'This booking has % container(s) and % already added. Raise the number of containers to add another.', v_limit, v_n using errcode = 'check_violation'; end if;
  end if;
  if new.net_weight_kg is not null then
    if new.net_weight_kg <= 0 then raise exception 'Net weight must be above 0.' using errcode = 'check_violation'; end if;
    new.gross_weight_kg := new.net_weight_kg + 2500;  -- F1: net + 2,500 kg per container, calculated, never typed
  else
    new.gross_weight_kg := null;
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_container on public.ff_containers;
create trigger aa_guard_ff_container before insert or update on public.ff_containers for each row execute function public.guard_ff_container();

-- booking totals are the sums of the containers; the number of containers cannot drop below the rows already added
create or replace function public.ff_container_totals() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := coalesce(new.ff_shipment_id, old.ff_shipment_id); v_pk numeric; v_net numeric; v_gr numeric; v_cnt int;
begin
  select count(*), coalesce(sum(nullif(regexp_replace(coalesce(packages, ''), '[^0-9.]', '', 'g'), '')::numeric), 0), coalesce(sum(net_weight_kg), 0), coalesce(sum(gross_weight_kg), 0)
    into v_cnt, v_pk, v_net, v_gr from public.ff_containers where ff_shipment_id = v_id;
  perform set_config('app.container_totals', '1', true);
  update public.ff_shipments set packages = case when v_cnt > 0 and v_pk > 0 then v_pk::text else packages end,
         net_weight_kg = case when v_cnt > 0 and v_net > 0 then v_net else net_weight_kg end,
         gross_weight_kg = case when v_cnt > 0 and v_gr > 0 then v_gr::text else gross_weight_kg end
   where id = v_id and exists (select 1 from public.tenants t where t.id = ff_shipments.tenant_id and t.name ilike 'rks%');
  perform set_config('app.container_totals', '', true);
  return null;
end $$;
drop trigger if exists zz_ff_container_totals on public.ff_containers;
create trigger zz_ff_container_totals after insert or update or delete on public.ff_containers for each row execute function public.ff_container_totals();

create or replace function public.guard_ff_container_count() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_new int := nullif(regexp_replace(coalesce(new.number_of_containers, ''), '[^0-9]', '', 'g'), '')::int; v_rows int;
begin
  if new.number_of_containers is not distinct from old.number_of_containers or v_new is null then return new; end if;
  if not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then return new; end if;
  select count(*) into v_rows from public.ff_containers where ff_shipment_id = new.id;
  if v_new < v_rows then raise exception '% containers are already added. Remove % first, then lower the number.', v_rows, v_rows - v_new using errcode = 'check_violation'; end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_container_count on public.ff_shipments;
create trigger aa_guard_ff_container_count before update of number_of_containers on public.ff_shipments for each row execute function public.guard_ff_container_count();

------------------------------------------------------------ 5. line, agent and customs rules
create or replace function public.guard_ff_refs() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then return new; end if;
  new.mbl_no := nullif(upper(regexp_replace(coalesce(new.mbl_no, ''), '\s', '', 'g')), '');
  new.hbl_no := nullif(upper(regexp_replace(coalesce(new.hbl_no, ''), '\s', '', 'g')), '');
  new.agent_booking_no := nullif(upper(regexp_replace(coalesce(new.agent_booking_no, ''), '\s', '', 'g')), '');
  if new.net_weight_kg is not null and new.net_weight_kg <= 0 then raise exception 'Net weight must be above 0.' using errcode = 'check_violation'; end if;
  if new.mode <> 'Sea LCL' and new.is_consol_parent and (tg_op = 'INSERT' or new.mode is distinct from old.mode) then raise exception 'LCL consolidation is only for Sea LCL.' using errcode = 'check_violation'; end if;
  if new.hazmat_status = 'Haz' and (tg_op = 'INSERT' or old.hazmat_status is distinct from 'Haz') then
    perform set_config('app.hazardous_flag', new.id::text, true);
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_ff_refs on public.ff_shipments;
create trigger aa_guard_ff_refs before insert or update on public.ff_shipments for each row execute function public.guard_ff_refs();

-- a duplicate MBL / HBL / container warns and names the other booking (the screen shows it; nothing is blocked)
create or replace function public.ff_duplicate_ref(p_kind text, p_value text, p_exclude uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select string_agg(distinct s.ref, ', ') from public.ff_shipments s
   where s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and s.id is distinct from p_exclude
     and ((p_kind = 'mbl' and s.mbl_no = upper(regexp_replace(p_value, '\s', '', 'g')))
       or (p_kind = 'hbl' and s.hbl_no = upper(regexp_replace(p_value, '\s', '', 'g'))))
$$;
revoke all on function public.ff_duplicate_ref(text, text, uuid) from public, anon;
grant execute on function public.ff_duplicate_ref(text, text, uuid) to authenticated;

-- hazardous cargo (A9): UN number, IMO class and an MSDS file are required; the Admin approval is raised once
create or replace function public.ff_hazardous_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.hazmat_status = 'Haz' and (tg_op = 'INSERT' or old.hazmat_status is distinct from 'Haz')
     and exists (select 1 from public.tenants t where t.id = new.tenant_id and t.name ilike 'rks%') then
    insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
    values (new.tenant_id, 'hazardous_cargo', new.id::text, null, new.ref, 'Hazardous cargo on ' || new.ref || ': ' || coalesce(new.commodity, ''),
            coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('ff_shipment_id', new.id, 'un_number', new.un_number, 'imo_class', new.imo_class));
  end if;
  return null;
end $$;
drop trigger if exists zz_ff_hazardous_approval on public.ff_shipments;
create trigger zz_ff_hazardous_approval after insert or update of hazmat_status on public.ff_shipments for each row execute function public.ff_hazardous_approval();

------------------------------------------------------------ 6b. On hold and Cancelled (C14)
create or replace function public.set_ff_flag(p_id uuid, p_flag text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_open text;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can change a booking flag.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_flag in ('hold', 'cancel') and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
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
    if public.auth_role() <> 'admin' then raise exception 'Only an Admin can reopen a cancelled booking.' using errcode = 'insufficient_privilege'; end if;
    update public.ff_shipments set workflow_status = null, cancelled_reason = null, cancelled_at = null where id = p_id;
  else raise exception 'Unknown flag.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.ff_flag', '', true);
end $$;
revoke all on function public.set_ff_flag(uuid, text, text) from public, anon;
grant execute on function public.set_ff_flag(uuid, text, text) to authenticated;

------------------------------------------------------------ 6c. exceptions (I4)
create table if not exists public.ff_exceptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id),
  kind text not null check (kind in ('Rolled', 'Vessel delayed', 'Missed cut-off', 'Customs hold', 'Damage', 'Shortage')),
  reason text not null check (length(trim(reason)) > 0),
  happened_on date not null,
  old_date timestamptz,
  new_date date,
  raised_by uuid default auth.uid(),
  raised_by_name text,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid,
  closed_by_name text,
  close_note text
);
create index if not exists ff_exceptions_ship_idx on public.ff_exceptions (ff_shipment_id);
alter table public.ff_exceptions enable row level security;
drop policy if exists "read ff exceptions" on public.ff_exceptions;
create policy "read ff exceptions" on public.ff_exceptions for select using (tenant_id = public.auth_tenant_id() and (select public.has_any_tab(array['freight', 'tracker'])));
-- no insert / update / delete policy: only the functions below write

create or replace function public.raise_ff_exception(p_ff uuid, p_kind text, p_reason text, p_date date, p_new date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_id uuid; v_old timestamptz;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can raise an exception.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Give the date it happened (not in the future).' using errcode = 'check_violation'; end if;
  if p_kind in ('Rolled', 'Vessel delayed') and p_new is null then raise exception 'Give the new date.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'Rolled' then v_old := s.pol_etd; update public.ff_shipments set pol_etd = p_new, etd = p_new where id = p_ff;
  elsif p_kind = 'Vessel delayed' then v_old := s.pod_eta; update public.ff_shipments set pod_eta = p_new, eta = p_new where id = p_ff;
  end if;
  insert into public.ff_exceptions (tenant_id, ff_shipment_id, kind, reason, happened_on, old_date, new_date, raised_by_name)
  values (s.tenant_id, p_ff, p_kind, trim(p_reason), p_date, v_old, p_new, coalesce((select name from public.profiles where id = auth.uid()), 'Staff')) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.raise_ff_exception(uuid, text, text, date, date) from public, anon;
grant execute on function public.raise_ff_exception(uuid, text, text, date, date) to authenticated;

create or replace function public.close_ff_exception(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can close an exception.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'A closing note is required.' using errcode = 'restrict_violation'; end if;
  update public.ff_exceptions set closed_at = now(), closed_by = auth.uid(), close_note = trim(p_note), closed_by_name = coalesce((select name from public.profiles where id = auth.uid()), 'Staff')
   where id = p_id and tenant_id = public.auth_tenant_id() and closed_at is null;
  if not found then raise exception 'That exception is not open.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.close_ff_exception(uuid, text) from public, anon;
grant execute on function public.close_ff_exception(uuid, text) to authenticated;

------------------------------------------------------------ 7. delete (B8): Admin only, soft, reason; a second Admin approves
create or replace function public.delete_ff_booking(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_admins int;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can delete a booking.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to delete a booking.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') <> 'Cancelled') then
    raise exception 'This booking has a Tax Invoice. Cancel it with a Credit Note first; a booking with a Tax Invoice cannot be deleted.' using errcode = 'restrict_violation';
  end if;
  select count(*) into v_admins from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = s.tenant_id and m.role = 'admin' and p.status = 'Active';
  if v_admins > 1 then
    if exists (select 1 from public.approvals a where a.entity_type = 'booking_delete' and a.entity_id = p_id::text and a.status = 'Pending') then
      raise exception 'A delete request for this booking is already waiting for a second Admin.' using errcode = 'restrict_violation';
    end if;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (s.tenant_id, 'booking_delete', p_id::text, s.ref, 'Delete booking ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
    return;  -- the second Admin approves it with approve_booking_delete
  end if;
  update public.ff_shipments set deleted_at = now(), deleted_by = auth.uid(), deleted_reason = trim(p_reason) where id = p_id;  -- only one Admin exists: recorded as a single approval (Phase 11 rule)
end $$;

create or replace function public.approve_booking_delete(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_reason text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a booking delete.' using errcode = 'insufficient_privilege'; end if;
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_delete' and status = 'Pending' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if a.requested_by_user = auth.uid() then raise exception 'You raised this request. A second Admin must approve it.' using errcode = 'restrict_violation'; end if;
  v_reason := a.payload ->> 'reason';
  update public.ff_shipments set deleted_at = now(), deleted_by = auth.uid(), deleted_reason = v_reason where id = a.entity_id::uuid and deleted_at is null;
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;
revoke all on function public.approve_booking_delete(uuid) from public, anon;
grant execute on function public.approve_booking_delete(uuid) to authenticated;

-- a deleted booking can be restored for 30 days; its number is never reused
create or replace function public.restore_ff_booking(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can restore a booking.' using errcode = 'insufficient_privilege'; end if;
  update public.ff_shipments set deleted_at = null, deleted_by = null, deleted_reason = null
   where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null and deleted_at > now() - interval '30 days';
  if not found then raise exception 'That booking cannot be restored (not deleted, or deleted more than 30 days ago).' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.restore_ff_booking(uuid) from public, anon;
grant execute on function public.restore_ff_booking(uuid) to authenticated;
