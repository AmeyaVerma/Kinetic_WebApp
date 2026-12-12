-- 1004  Kinetic NVOCC: boxes on a booking, CRO versions, allocation and pick-up checks, booking status worked out from the boxes
-- Screens: K02 NVOCC bookings (status chips, boxes column), K04 booking overview, K05 Containers & CRO.
-- Adapted from the pack's 003 and checked against main (cro_documents 0005/0012/0131, bookings 0005/0063, bls 0088,
-- can_read_nvocc/can_write_nvocc 0312, portal_can_see_booking 0094). Needs 1000 and 1002 first.
-- Kinetic only: every function refuses a booking that is not Kinetic's (kl_tenant). RKS and Fedrex are untouched.
-- Not taken from the pack: bookings.booking_type (decision 4 leaves one value, 'cargo', so the column adds nothing).
-- Changed from the pack: a box can be ALLOCATED to a booking before the depot hands it out (K05 "Allocate boxes"),
-- so booking_containers.picked_at is empty until the gate-out; BL steps read bls.lifecycle ('Approved'/'Released') and
-- bls.status <> 'Cancelled', which is how main's BL module stores them.

-- ---------------------------------------------------------------------------
-- 1. Size group used on CRO, allocation and pick-up: '20GP', '40HC', '40RF', '20OT' ...
--    Live data has type 'HD' on 330 20 FT Kinetic boxes; mapped to GP (pack decision 10).
-- ---------------------------------------------------------------------------
create or replace function public.kl_size_group(p_size text, p_type text) returns text language sql immutable as $$
  select coalesce(substring(coalesce(p_size,'') from '\d+'), '') ||
         case upper(coalesce(p_type,'')) when 'REF' then 'RF' when 'RH' then 'RF' when 'HD' then 'GP' when '' then 'GP' else upper(p_type) end $$;

-- ---------------------------------------------------------------------------
-- 2. CRO: extend the live cro_documents table (live columns: id, tenant_id, booking_id, status, container_no, issued_at, valid_until).
--    RKS rows keep every new column empty / default, and RKS screens do not read them.
-- ---------------------------------------------------------------------------
alter table public.cro_documents
  add column if not exists cro_no      text,
  add column if not exists size_group  text,
  add column if not exists qty         integer not null default 1,
  add column if not exists depot_id    uuid references public.empty_depots(id),
  add column if not exists released_to text,
  add column if not exists free_days   integer,
  add column if not exists version     integer not null default 1,
  add column if not exists issued_by   uuid,
  add column if not exists voided_at   timestamptz,
  add column if not exists void_reason text;
do $$ begin
  alter table public.cro_documents add constraint cro_documents_qty_chk check (qty > 0);
exception when duplicate_object or duplicate_table then null; end $$;
-- One live CRO per booking, size and depot; a change is a new version and the old one is voided.
create unique index if not exists cro_one_live_per_size on public.cro_documents (booking_id, size_group, coalesce(depot_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where voided_at is null and status = 'Issued' and size_group is not null;

-- ---------------------------------------------------------------------------
-- 3. Boxes on a booking
-- ---------------------------------------------------------------------------
create table if not exists public.booking_containers (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default public.auth_tenant_id(),
  booking_id     uuid not null references public.bookings(id),
  container_id   uuid not null references public.containers(id),
  cro_id         uuid references public.cro_documents(id),
  size_group     text not null,
  seal_no        text,
  vgm_kg         numeric check (vgm_kg is null or vgm_kg > 0),
  vgm_by         text,
  allocated_at   timestamptz not null default now(),
  picked_at      timestamptz,           -- the depot gate-out (EIR); empty while only allocated
  released_at    timestamptz,           -- back empty, swapped, unallocated or handed to an import booking
  release_reason text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now()
);
-- A box sits on one live booking only (edge case: the same box allocated or picked twice)
create unique index if not exists booking_containers_one_open on public.booking_containers (container_id) where released_at is null;
create index if not exists booking_containers_booking on public.booking_containers (booking_id);

alter table public.booking_containers enable row level security;
revoke all on public.booking_containers from anon;
grant select, update on public.booking_containers to authenticated;
drop policy if exists "kl booking boxes read" on public.booking_containers;
create policy "kl booking boxes read" on public.booking_containers for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
drop policy if exists "kl booking boxes portal read" on public.booking_containers;
create policy "kl booking boxes portal read" on public.booking_containers for select to authenticated
  using (public.portal_can_see_booking(booking_id));
-- Seal and VGM are typed on the booking; everything else changes only through the functions below.
drop policy if exists "kl booking boxes write" on public.booking_containers;
create policy "kl booking boxes write" on public.booking_containers for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_nvocc()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_nvocc()));
revoke update on public.booking_containers from authenticated;
grant update (seal_no, vgm_kg, vgm_by) on public.booking_containers to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Shared checks for allocation and pick-up (flow doc E10 to E13)
-- ---------------------------------------------------------------------------
create or replace function public.kl_box_problem(c public.containers, p_at timestamptz) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_group text := public.kl_size_group(c.size, c.container_type);
begin
  if coalesce(c.fleet_status, '') <> 'available' then
    return format('%s is %s (%s), not available', c.container_no, coalesce(c.fleet_status, 'not set'), public.kl_fleet_group(c.fleet_status));
  end if;
  -- Live data (10 Dec): the Kinetic boxes have no CSC expiry yet, so kl_settings.csc_missing_blocks starts false.
  if c.csc_expiry is null and coalesce((public.kl_setting('csc_missing_blocks'))::text::boolean, true) then
    return format('%s has no CSC expiry on file', c.container_no);
  end if;
  if c.csc_expiry is not null and c.csc_expiry < p_at::date then return format('%s CSC plate expired on %s', c.container_no, to_char(c.csc_expiry, 'DD/MM/YYYY')); end if;
  if v_group like '%RF' and (c.pti_valid_until is null or c.pti_valid_until < p_at::date) then
    return format('Reefer %s has no valid pre-trip inspection', c.container_no);
  end if;
  return null;
end $$;
revoke all on function public.kl_box_problem(public.containers, timestamptz) from public, anon, authenticated;

create or replace function public.kl_booking_for_boxes(p_booking uuid) returns public.bookings
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype;
begin
  if not (public.is_admin() or public.can_write_nvocc() or public.can('kl.equipment.use')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  -- named columns only (never a whole-row read of bookings)
  select id, tenant_id, booking_ref, module, direction, cancelled, voided, hold_reason, container_qty, number_of_containers, depot_id
    into b.id, b.tenant_id, b.booking_ref, b.module, b.direction, b.cancelled, b.voided, b.hold_reason, b.container_qty, b.number_of_containers, b.depot_id
    from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Booking not found'; end if;
  if not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then raise exception 'Boxes on a booking are a Kinetic NVOCC feature' using errcode = '42501'; end if;
  if b.cancelled or coalesce(b.voided, false) then raise exception 'Booking % is cancelled', b.booking_ref; end if;
  if b.hold_reason is not null then raise exception 'Booking % is on hold: %', b.booking_ref, b.hold_reason; end if;
  return b;
end $$;
revoke all on function public.kl_booking_for_boxes(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. CRO: issue (or re-issue as the next version) for one size and depot
-- ---------------------------------------------------------------------------
create or replace function public.kl_issue_cro(p_booking uuid, p_size_group text, p_qty integer, p_depot uuid,
                                               p_valid_until date, p_released_to text default null, p_free_days integer default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_old public.cro_documents%rowtype; v_ver int := 1; v_id uuid; v_no text;
begin
  b := public.kl_booking_for_boxes(p_booking);
  p_depot := coalesce(p_depot, b.depot_id);   -- the booking's Empty Pickup Depot (main's CRO gate in 0262 needs it set)
  if b.direction <> 'Export' then raise exception 'A CRO is for export bookings'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter how many boxes the CRO releases'; end if;
  if p_valid_until is null then raise exception 'Enter how long the CRO is valid'; end if;
  select * into v_old from public.cro_documents
   where booking_id = b.id and size_group = upper(p_size_group) and depot_id is not distinct from p_depot
     and status = 'Issued' and voided_at is null for update;
  if found then
    v_ver := v_old.version + 1;
    update public.cro_documents set voided_at = now(), void_reason = format('Replaced by version %s', v_ver) where id = v_old.id;
  end if;
  v_no := b.booking_ref || '_CRO_' || p_qty || 'X' || coalesce(substring(p_size_group from '\d+'), '') || case when v_ver > 1 then '_V' || v_ver else '' end;
  insert into public.cro_documents (tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, depot_id,
                                    released_to, free_days, version, issued_by)
  values (b.tenant_id, b.id, 'Issued', now(), p_valid_until, v_no, upper(p_size_group), p_qty, p_depot,
          nullif(trim(p_released_to), ''), p_free_days, v_ver, auth.uid())
  returning id into v_id;
  -- boxes already allocated for this size point at the live CRO
  update public.booking_containers set cro_id = v_id
   where booking_id = b.id and size_group = upper(p_size_group) and released_at is null;
  return v_id;
end $$;

create or replace function public.kl_void_cro(p_cro uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.cro_documents%rowtype;
begin
  select * into r from public.cro_documents where id = p_cro and tenant_id = public.auth_tenant_id() for update;
  if not found or r.voided_at is not null then raise exception 'CRO not found or already void'; end if;
  perform public.kl_booking_for_boxes(r.booking_id);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  if exists (select 1 from public.booking_containers where cro_id = r.id and picked_at is not null and released_at is null) then
    raise exception 'Boxes have already left the depot on this CRO; issue a new version instead';
  end if;
  update public.cro_documents set voided_at = now(), void_reason = p_reason where id = r.id;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Allocation (K05) and its undo
-- ---------------------------------------------------------------------------
create or replace function public.kl_allocate_box(p_booking uuid, p_container_no text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; c public.containers%rowtype; v_group text; v_cro public.cro_documents%rowtype;
        v_open int; v_cap int; v_id uuid; v_why text;
begin
  b := public.kl_booking_for_boxes(p_booking);
  if b.direction <> 'Export' then raise exception 'Import boxes are attached from the manifest, not allocated'; end if;
  select * into c from public.containers
   where tenant_id = b.tenant_id and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Container % is not in the fleet', p_container_no; end if;
  v_why := public.kl_box_problem(c, now());
  if v_why is not null then raise exception '%', v_why; end if;
  if exists (select 1 from public.booking_containers where container_id = c.id and released_at is null) then
    raise exception '% is already on a live booking', c.container_no;
  end if;
  v_group := public.kl_size_group(c.size, c.container_type);
  select * into v_cro from public.cro_documents
   where booking_id = b.id and size_group = v_group and status = 'Issued' and voided_at is null order by version desc limit 1;
  select count(*) into v_open from public.booking_containers
   where booking_id = b.id and size_group = v_group and released_at is null;
  -- With a live CRO the CRO quantity is the cap; before it, the booking's box count is.
  v_cap := coalesce(v_cro.qty, nullif(b.container_qty, 0), nullif(substring(coalesce(b.number_of_containers, '') from '\d+'), '')::int, 0);
  if v_cap > 0 and v_open >= v_cap then raise exception 'All % x % on % are already allocated', v_cap, v_group, b.booking_ref; end if;
  insert into public.booking_containers (tenant_id, booking_id, container_id, cro_id, size_group)
  values (b.tenant_id, b.id, c.id, v_cro.id, v_group) returning id into v_id;
  return v_id;
end $$;

create or replace function public.kl_unallocate_box(p_booking_container uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r public.booking_containers%rowtype;
begin
  select * into r from public.booking_containers where id = p_booking_container and tenant_id = public.auth_tenant_id() for update;
  if not found or r.released_at is not null then raise exception 'Not an open allocation'; end if;
  perform public.kl_booking_for_boxes(r.booking_id);
  if r.picked_at is not null then raise exception 'The box has left the depot; cancel the gate-out in Depot moves instead'; end if;
  update public.booking_containers set released_at = now(), release_reason = 'unallocated' where id = r.id;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Pick-up: the depot gate-out against a live CRO. Uses the box's allocation if there is one.
-- ---------------------------------------------------------------------------
create or replace function public.kl_pickup_box(p_booking uuid, p_container_no text, p_depot uuid, p_at timestamptz default now(), p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; c public.containers%rowtype; v_group text; v_cro public.cro_documents%rowtype;
        v_open int; v_id uuid; v_why text; v_alloc public.booking_containers%rowtype;
begin
  b := public.kl_booking_for_boxes(p_booking);
  select * into c from public.containers
   where tenant_id = b.tenant_id and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Container % is not in the fleet', p_container_no; end if;
  v_why := public.kl_box_problem(c, p_at);
  if v_why is not null then raise exception '%', v_why; end if;
  select * into v_alloc from public.booking_containers where container_id = c.id and released_at is null;
  if found and v_alloc.booking_id <> b.id then raise exception '% is allocated to another booking', c.container_no; end if;
  v_group := public.kl_size_group(c.size, c.container_type);
  select * into v_cro from public.cro_documents
   where booking_id = b.id and size_group = v_group and status = 'Issued' and voided_at is null
     and (p_depot is null or depot_id is null or depot_id = p_depot)
   order by version desc limit 1;
  if not found then raise exception 'No live CRO on % for %', b.booking_ref, v_group; end if;
  if v_cro.valid_until is not null and v_cro.valid_until < p_at::date then
    raise exception 'CRO for % expired on %', b.booking_ref, to_char(v_cro.valid_until, 'DD/MM/YYYY');
  end if;
  if v_alloc.id is null then
    select count(*) into v_open from public.booking_containers
     where booking_id = b.id and size_group = v_group and released_at is null;
    if v_open >= v_cro.qty then raise exception 'All % x % on the CRO are already allocated or picked up', v_cro.qty, v_group; end if;
    insert into public.booking_containers (tenant_id, booking_id, container_id, cro_id, size_group)
    values (b.tenant_id, b.id, c.id, v_cro.id, v_group) returning id into v_id;
  else
    v_id := v_alloc.id;
    update public.booking_containers set cro_id = v_cro.id where id = v_id;
  end if;
  -- the event sets picked_at (trigger below) and moves the box to empty_out (1002)
  insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, depot_id, source, note)
  values (b.tenant_id, c.id, 'gate_out_depot', p_at, b.id, coalesce(p_depot, v_cro.depot_id), 'staff', p_note);
  return v_id;
end $$;

-- Import bookings: the box is already afloat (loaded abroad under the agent's export), so there is no pick-up.
create or replace function public.kl_attach_import_box(p_booking uuid, p_container_no text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; c public.containers%rowtype; v_id uuid;
begin
  if not (public.is_admin() or public.can_write_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  b := public.kl_booking_for_boxes(p_booking);
  if b.direction <> 'Import' then raise exception 'Not an import booking'; end if;
  select * into c from public.containers where tenant_id = b.tenant_id
     and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Container % is not in the fleet', p_container_no; end if;
  if coalesce(c.fleet_status, '') not in ('on_vessel', 'in_transshipment') then
    raise exception '% is %, expected on the water', c.container_no, coalesce(c.fleet_status, 'not set');
  end if;
  update public.booking_containers set released_at = now(), release_reason = 'handed_to_import'
   where container_id = c.id and released_at is null;
  insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
  values (b.tenant_id, b.id, c.id, public.kl_size_group(c.size, c.container_type), now()) returning id into v_id;
  update public.containers set current_booking_id = b.id where id = c.id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Event hooks. Trigger names sort before 1002's kl_container_events_check, so the booking is filled first.
-- ---------------------------------------------------------------------------
-- A gate-out recorded in Depot moves takes the booking from the box's allocation.
create or replace function public.kl_container_events_book() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.event = 'gate_out_depot' and new.booking_id is null then
    select booking_id into new.booking_id from public.booking_containers where container_id = new.container_id and released_at is null;
  end if;
  return new;
end $$;
drop trigger if exists kl_container_events_book on public.container_events;
create trigger kl_container_events_book before insert on public.container_events
  for each row execute function public.kl_container_events_book();

-- Pick-up marks the allocation; an empty back (or a cancelled pick-up) frees the box.
create or replace function public.kl_container_events_release() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.event = 'gate_out_depot' then
    update public.booking_containers set picked_at = new.event_at
     where container_id = new.container_id and booking_id = new.booking_id and released_at is null and picked_at is null;
    if not found and new.booking_id is not null then   -- a gate-out with no allocation: record it on the booking
      insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
      select new.tenant_id, new.booking_id, c.id, public.kl_size_group(c.size, c.container_type), new.event_at
        from public.containers c where c.id = new.container_id
         and not exists (select 1 from public.booking_containers x where x.container_id = c.id and x.released_at is null);
    end if;
  elsif new.event in ('gate_in_depot', 'cancel_pickup', 'lease_return') then
    update public.booking_containers set released_at = new.event_at,
           release_reason = case new.event when 'cancel_pickup' then 'swapped' else 'returned' end
     where container_id = new.container_id and released_at is null and picked_at is not null;
  end if;
  return new;
end $$;
drop trigger if exists kl_container_events_release on public.container_events;
create trigger kl_container_events_release after insert on public.container_events
  for each row execute function public.kl_container_events_release();

-- ---------------------------------------------------------------------------
-- 9. Booking status is worked out, never typed. K02 and the portal (P01) show it.
--    Booked, CRO issued, Empty out, Gated in, BL approved, Sailed, BL released, Arrived, Delivered, Empty returned.
--    Hold and Cancelled sit on top. Closed comes from invoices (P6) and is not set here.
-- ---------------------------------------------------------------------------
create or replace function public.kl_booking_status(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  with b as (select id, cancelled, voided, hold_reason from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id()),
  boxes as (
    select bc.container_id, bc.released_at, bc.release_reason,
           (select e.to_status from public.container_events e
             where e.container_id = bc.container_id and e.booking_id = bc.booking_id and e.cancelled_at is null
             order by e.event_at desc, e.created_at desc limit 1) as st
      from public.booking_containers bc
     where bc.booking_id = p_booking and bc.picked_at is not null
       and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')),
  agg as (
    select count(*) n,
           count(*) filter (where st = 'full_in') at_port,
           count(*) filter (where st in ('on_vessel', 'in_transshipment')) sailing,
           count(*) filter (where st = 'discharged') arrived,
           count(*) filter (where st = 'full_out') delivered,
           count(*) filter (where released_at is not null) back
      from boxes),
  hbl as (
    select coalesce(bool_or(lifecycle in ('Approved', 'Released')), false) approved, coalesce(bool_or(lifecycle = 'Released'), false) released
      from public.bls where booking_id = p_booking and role = 'House' and status <> 'Cancelled')
  select case
    when b.cancelled or coalesce(b.voided, false) then 'Cancelled'
    when b.hold_reason is not null then 'Hold'
    when a.n = 0 and exists (select 1 from public.cro_documents c where c.booking_id = b.id and c.status = 'Issued' and c.voided_at is null) then 'CRO issued'
    when a.n = 0 then 'Booked'
    when a.back = a.n then 'Empty returned'
    when a.delivered > 0 then 'Delivered'
    when a.arrived > 0 then 'Arrived'
    when a.sailing > 0 and h.released then 'BL released'
    when a.sailing > 0 then 'Sailed'
    when a.at_port = a.n and h.approved then 'BL approved'
    when a.at_port = a.n then 'Gated in'
    else 'Empty out' end
  from b, agg a, hbl h $$;

-- For the K02 list: one call for many bookings, with the box counts the list shows.
create or replace function public.kl_booking_statuses(p_ids uuid[])
returns table (booking_id uuid, status text, allocated integer, picked integer, at_port integer, returned integer)
language sql stable security definer set search_path to 'public' as $$
  select b.id, public.kl_booking_status(b.id),
         (select count(*)::int from public.booking_containers x where x.booking_id = b.id and coalesce(x.release_reason, '') not in ('swapped', 'unallocated', 'handed_to_import')),
         (select count(*)::int from public.booking_containers x where x.booking_id = b.id and x.picked_at is not null and coalesce(x.release_reason, '') not in ('swapped', 'unallocated')),
         (select count(*)::int from public.booking_containers x join public.containers c on c.id = x.container_id
           where x.booking_id = b.id and x.released_at is null and c.fleet_status = 'full_in'),
         (select count(*)::int from public.booking_containers x where x.booking_id = b.id and x.release_reason = 'returned')
    from public.bookings b
   where b.id = any(p_ids) and b.tenant_id = public.auth_tenant_id() and public.kl_tenant(b.tenant_id) and (select public.can_read_nvocc()) $$;

revoke all on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer) from public, anon;
revoke all on function public.kl_void_cro(uuid, text) from public, anon;
revoke all on function public.kl_allocate_box(uuid, text) from public, anon;
revoke all on function public.kl_unallocate_box(uuid) from public, anon;
revoke all on function public.kl_pickup_box(uuid, text, uuid, timestamptz, text) from public, anon;
revoke all on function public.kl_attach_import_box(uuid, text) from public, anon;
revoke all on function public.kl_booking_status(uuid) from public, anon;
revoke all on function public.kl_booking_statuses(uuid[]) from public, anon;
revoke all on function public.kl_container_events_book() from public, anon, authenticated;
revoke all on function public.kl_container_events_release() from public, anon, authenticated;
grant execute on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer) to authenticated;
grant execute on function public.kl_void_cro(uuid, text) to authenticated;
grant execute on function public.kl_allocate_box(uuid, text) to authenticated;
grant execute on function public.kl_unallocate_box(uuid) to authenticated;
grant execute on function public.kl_pickup_box(uuid, text, uuid, timestamptz, text) to authenticated;
grant execute on function public.kl_attach_import_box(uuid, text) to authenticated;
grant execute on function public.kl_booking_status(uuid) to authenticated;
grant execute on function public.kl_booking_statuses(uuid[]) to authenticated;
