-- 0259: K6 NVOCC booking page rules (Kinetic). NOT APPLIED: waits for Ameya's own yes.
-- Applied (when approved) through execute_sql as one begin; ... commit; transaction, because apply_migration crashes the connector.
--  1. Hold with a reason replaces Cancel / Void / Delete on NVOCC bookings. Staff can hold; only an Admin can resume, staff send a resume request
--     (approval type 'booking_resume', the same one Freight FWD uses; approve_booking_resume now also resumes an NVOCC booking).
--  2. Cancel and Void can no longer be set on a booking (old cancelled rows stay readable, nothing is dropped).
--  3. Direction must match the ports: an Export starts at an Indian port, an Import ends at one (only when the port is known).
--  4. Moving a booking off Booked (confirmed) needs customer, POL, POD, container type and quantity, an MBL number and an agent;
--     a Haz booking also needs UN number, IMO class, packing group, flash point, an MSDS file and an approved 'hazardous_cargo' approval.
--  5. A Haz booking raises its Admin approval once.
-- Only the bookings table (Kinetic NVOCC) and approve_booking_resume change. Freight FWD / RKS tables are not touched.

alter table public.bookings add column if not exists hold_reason text;
alter table public.bookings add column if not exists held_at timestamptz;
alter table public.bookings add column if not exists held_by text;
alter table public.bookings add column if not exists held_from_status text;

-- true = Indian port, false = a known port that is not Indian, null = cannot tell (blank or not in the ports master)
create or replace function public.bk_port_is_indian(p text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case
    when coalesce(trim(p), '') = '' then null
    when exists (select 1 from public.sea_ports s where (upper(s.code) = upper(trim(p)) or upper(s.name) = upper(trim(p))) and s.country ~* '^(india|in|ind)$') then true
    when exists (select 1 from public.sea_ports s where (upper(s.code) = upper(trim(p)) or upper(s.name) = upper(trim(p)))) then false
    when upper(trim(p)) ~ '^IN[A-Z0-9]{3}$' then true
    when upper(trim(p)) ~ '^[A-Z]{2}[A-Z0-9]{3}$' then false
    else null end
$$;

create or replace function public.bk_k6_rules() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_o boolean; v_d boolean; v_miss text[] := '{}'; a public.approvals%rowtype; h jsonb;
begin
  -- 2. no new Cancel / Void
  if tg_op = 'INSERT' then
    if coalesce(new.cancelled, false) or coalesce(new.voided, false) or new.workflow_status = 'Cancelled' then
      raise exception 'A booking cannot be cancelled or voided. Put it on hold with a reason.' using errcode = 'restrict_violation'; end if;
  else
    if (new.cancelled and not coalesce(old.cancelled, false)) or (new.voided and not coalesce(old.voided, false)) or (new.workflow_status = 'Cancelled' and old.workflow_status is distinct from 'Cancelled') then
      raise exception 'A booking cannot be cancelled or voided. Put it on hold with a reason.' using errcode = 'restrict_violation'; end if;
  end if;

  -- 1. hold: a reason is needed to enter it, only an Admin leaves it (staff send a resume request)
  if tg_op = 'UPDATE' and new.workflow_status is distinct from old.workflow_status then
    if new.workflow_status = 'Hold' then
      if coalesce(trim(new.hold_reason), '') = '' then raise exception 'A reason is required to put a booking on hold.' using errcode = 'restrict_violation'; end if;
      new.held_at := coalesce(new.held_at, now());
      new.held_from_status := coalesce(new.held_from_status, old.workflow_status);
    elsif old.workflow_status = 'Hold' then
      if auth.uid() is not null and public.auth_role() <> 'admin' then
        raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege'; end if;
      new.hold_reason := null; new.held_at := null; new.held_by := null; new.held_from_status := null;
    end if;
  end if;

  -- 3. direction matches the ports
  if tg_op = 'INSERT' or new.direction is distinct from old.direction or new.pol is distinct from old.pol or new.pod is distinct from old.pod then
    v_o := public.bk_port_is_indian(new.pol); v_d := public.bk_port_is_indian(new.pod);
    if new.direction = 'Export' and v_o is false then raise exception 'An Export must start at an Indian port: the Port of Loading is not one.' using errcode = 'restrict_violation'; end if;
    if new.direction = 'Import' and v_d is false then raise exception 'An Import must end at an Indian port: the Port of Destination is not one.' using errcode = 'restrict_violation'; end if;
  end if;

  -- 4. confirmed = leaving Booked for a working status
  if tg_op = 'UPDATE' and old.workflow_status = 'Booked' and new.workflow_status not in ('Booked', 'Hold', 'Cancelled') then
    if coalesce(trim(new.booking_party_id), '') = '' and coalesce(trim(new.booking_party_name), '') = '' then v_miss := array_append(v_miss, 'customer'); end if;
    if coalesce(trim(new.pol), '') = '' then v_miss := array_append(v_miss, 'port of loading'); end if;
    if coalesce(trim(new.pod), '') = '' then v_miss := array_append(v_miss, 'port of destination'); end if;
    if coalesce(trim(new.container_type), '') = '' or coalesce(new.container_qty, 0) < 1 then v_miss := array_append(v_miss, 'container type and quantity'); end if;
    if coalesce(trim(new.mbl_no), '') = '' then v_miss := array_append(v_miss, 'MBL number'); end if;
    if coalesce(trim(new.origin_agent_id), '') = '' and coalesce(trim(new.destination_agent_id), '') = '' and new.pod_agent_id is null then v_miss := array_append(v_miss, 'an agent'); end if;
    if new.hazmat_status = 'Haz' then
      h := coalesce(new.hazmat_details, '{}'::jsonb);
      if coalesce(trim(h ->> 'unNo'), '') = '' then v_miss := array_append(v_miss, 'UN number'); end if;
      if coalesce(trim(h ->> 'imoClass'), '') = '' then v_miss := array_append(v_miss, 'IMO class'); end if;
      if coalesce(trim(h ->> 'packagingGroup'), '') = '' then v_miss := array_append(v_miss, 'packing group'); end if;
      if coalesce(trim(h ->> 'flashPoint'), '') = '' then v_miss := array_append(v_miss, 'flash point'); end if;
      if coalesce(trim(new.msds_path), '') = '' then v_miss := array_append(v_miss, 'MSDS file'); end if;
      if not exists (select 1 from public.approvals x where x.entity_type = 'hazardous_cargo' and x.entity_id = new.id::text and x.status = 'Approved') then v_miss := array_append(v_miss, 'Admin approval of the hazardous cargo'); end if;
    end if;
    if array_length(v_miss, 1) > 0 then
      raise exception 'This booking cannot be confirmed yet. Missing: %.', array_to_string(v_miss, ', ') using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists aa_bk_k6_rules on public.bookings;
create trigger aa_bk_k6_rules before insert or update on public.bookings for each row execute function public.bk_k6_rules();

-- 5. the Admin approval for a Haz booking, raised once
create or replace function public.bk_haz_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.hazmat_status = 'Haz' and not exists (select 1 from public.approvals x where x.entity_type = 'hazardous_cargo' and x.entity_id = new.id::text and x.status in ('Pending', 'Approved')) then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (new.tenant_id, 'hazardous_cargo', new.id::text, new.booking_ref, 'Hazardous cargo on ' || new.booking_ref || ': ' || coalesce(new.commodity, ''),
            coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('booking_id', new.id, 'un_number', new.hazmat_details ->> 'unNo', 'imo_class', new.hazmat_details ->> 'imoClass'));
  end if;
  return null;
end $$;
drop trigger if exists zz_bk_haz_approval on public.bookings;
create trigger zz_bk_haz_approval after insert or update of hazmat_status on public.bookings for each row execute function public.bk_haz_approval();

-- Hold, resume and resume request for NVOCC bookings
create or replace function public.nvocc_set_hold(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot hold a booking.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to put a booking on hold.' using errcode = 'restrict_violation'; end if;
  select * into b from public.bookings where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if b.workflow_status = 'Hold' then raise exception 'This booking is already on hold.' using errcode = 'restrict_violation'; end if;
  update public.bookings set workflow_status = 'Hold', hold_reason = trim(p_reason), held_by = coalesce((select name from public.profiles where id = auth.uid()), 'Staff') where id = p_id;
end $$;

create or replace function public.nvocc_resume(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.bookings where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if b.workflow_status <> 'Hold' then raise exception 'This booking is not on hold.' using errcode = 'restrict_violation'; end if;
  update public.bookings set workflow_status = coalesce(nullif(b.held_from_status, ''), 'Booked') where id = p_id;
end $$;

create or replace function public.nvocc_request_resume(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype;
begin
  select * into b from public.bookings where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if b.workflow_status <> 'Hold' then raise exception 'This booking is not on hold.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_resume' and a.entity_id = p_id::text and a.status = 'Pending') then raise exception 'A resume request is already waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'booking_resume', p_id::text, b.booking_ref, 'Resume booking ' || b.booking_ref || coalesce(': ' || nullif(trim(p_note), ''), ''),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('note', p_note, 'held_for', b.hold_reason));
end $$;

-- approve_booking_resume: Freight FWD path kept exactly as it was; a booking id that is an NVOCC booking resumes that booking instead
create or replace function public.approve_booking_resume(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; b public.bookings%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_resume' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a resume.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.bookings where id::text = a.entity_id and tenant_id = a.tenant_id;
  if found then
    update public.bookings set workflow_status = coalesce(nullif(b.held_from_status, ''), 'Booked') where id = b.id and workflow_status = 'Hold';
  else
    perform set_config('app.ff_flag', '1', true);
    update public.ff_shipments set on_hold = false, hold_reason = null where id = a.entity_id::uuid and tenant_id = a.tenant_id;
    perform set_config('app.ff_flag', '', true);
  end if;
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;

grant execute on function public.nvocc_set_hold(uuid, text), public.nvocc_resume(uuid), public.nvocc_request_resume(uuid, text) to authenticated;
revoke execute on function public.nvocc_set_hold(uuid, text), public.nvocc_resume(uuid), public.nvocc_request_resume(uuid, text) from public, anon;
