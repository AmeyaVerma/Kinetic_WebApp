-- 003  Boxes on a booking, CRO, pickup checks, derived booking status
-- Screens: K03 New booking, K04 Booking overview, K05 Containers and CRO, K02 list status chips
-- DRAFT. Dry-run locally only.

-- ---------------------------------------------------------------------------
-- 1. Booking type. Decision 4 (11 Dec): empty repositioning is NOT a booking; each empty move is a
--    depot move on the box (container_events in 002). Only cargo bookings exist.
-- ---------------------------------------------------------------------------
alter table public.bookings add column if not exists booking_type text not null default 'cargo';
do $$ begin
  alter table public.bookings add constraint bookings_booking_type_chk check (booking_type in ('cargo'));
exception when duplicate_object or duplicate_table then null; end $$;

-- Size group used on CRO and pickup: '20GP', '40HC', '40RF', '20OT' ...
create or replace function public.kl_size_group(p_size text, p_type text) returns text language sql immutable as $$
  select substring(coalesce(p_size,'') from '\d+') ||
         case upper(coalesce(p_type,'')) when 'REF' then 'RF' when 'HD' then 'GP' when '' then 'GP' else upper(p_type) end $$;
-- note: live data has type 'HD' on 330 20 FT boxes; mapped to GP above (decision 10, default).

-- ---------------------------------------------------------------------------
-- 2. CRO: extend the live cro_documents table (live columns: id, tenant_id, booking_id, status, container_no, issued_at, valid_until)
-- ---------------------------------------------------------------------------
alter table public.cro_documents
  add column if not exists cro_no      text,
  add column if not exists size_group  text,
  add column if not exists qty         integer not null default 1 check (qty > 0),
  add column if not exists depot_id    uuid references public.empty_depots(id),
  add column if not exists version     integer not null default 1,
  add column if not exists issued_by   uuid,
  add column if not exists voided_at   timestamptz,
  add column if not exists void_reason text;
-- One CRO per booking, size and depot is live at a time; a change is a new version, the old one is voided.
create unique index if not exists cro_one_live_per_size on public.cro_documents (booking_id, size_group, depot_id)
  where voided_at is null and status = 'Issued';

-- ---------------------------------------------------------------------------
-- 3. Boxes on a booking
-- ---------------------------------------------------------------------------
create table if not exists public.booking_containers (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  booking_id    uuid not null references public.bookings(id),
  container_id  uuid not null references public.containers(id),
  cro_id        uuid references public.cro_documents(id),
  size_group    text not null,
  seal_no       text,
  vgm_kg        numeric check (vgm_kg is null or vgm_kg > 0),
  vgm_by        text,
  picked_at     timestamptz not null,
  released_at   timestamptz,           -- set when the box is back empty, or swapped out
  release_reason text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now()
);
-- A box can sit on only one open booking at a time (edge case: same box picked twice)
create unique index if not exists booking_containers_one_open on public.booking_containers (container_id) where released_at is null;
create index if not exists booking_containers_booking on public.booking_containers (booking_id);

alter table public.booking_containers enable row level security;
drop policy if exists "kl booking boxes read" on public.booking_containers;
create policy "kl booking boxes read" on public.booking_containers for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
drop policy if exists "kl booking boxes portal read" on public.booking_containers;
create policy "kl booking boxes portal read" on public.booking_containers for select
  using (public.portal_can_see_booking(booking_id));
drop policy if exists "kl booking boxes write" on public.booking_containers;
create policy "kl booking boxes write" on public.booking_containers for update
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_nvocc()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_nvocc()));
-- Inserts only through kl_pickup_box() so the checks always run.

-- ---------------------------------------------------------------------------
-- 4. Pickup: every check from the flow doc in one place (E10 to E13)
-- ---------------------------------------------------------------------------
create or replace function public.kl_pickup_box(p_booking uuid, p_container_no text, p_depot uuid, p_at timestamptz default now())
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  b public.bookings%rowtype;
  c public.containers%rowtype;
  v_group text;
  v_cro public.cro_documents%rowtype;
  v_open int;
  v_id uuid;
begin
  if not (public.is_admin() or public.can_write_nvocc() or public.can('kl.equipment.use')) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Booking not found'; end if;
  if b.cancelled or b.voided then raise exception 'Booking % is cancelled', b.booking_ref; end if;
  if b.hold_reason is not null then raise exception 'Booking % is on hold: %', b.booking_ref, b.hold_reason; end if;

  select * into c from public.containers
   where tenant_id = b.tenant_id and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Container % is not in the fleet', p_container_no; end if;
  if coalesce(c.fleet_status, '') <> 'available' then
    raise exception '% is % (%), not available', c.container_no, coalesce(c.fleet_status, 'not set'), public.kl_fleet_group(c.fleet_status);
  end if;
  -- Live data (10 Dec): all 344 Kinetic boxes have no CSC expiry. Until it is loaded, kl_settings.csc_missing_blocks
  -- is false and a missing date only passes; an expired date always blocks.
  if c.csc_expiry is null and coalesce((public.kl_setting('csc_missing_blocks'))::boolean, true) then
    raise exception '% has no CSC expiry on file', c.container_no;
  end if;
  if c.csc_expiry is not null and c.csc_expiry < p_at::date then raise exception '% CSC plate expired on %', c.container_no, c.csc_expiry; end if;
  v_group := public.kl_size_group(c.size, c.container_type);
  if v_group like '%RF' and (c.pti_valid_until is null or c.pti_valid_until < p_at::date) then
    raise exception 'Reefer % has no valid pre-trip inspection', c.container_no;
  end if;

  select * into v_cro from public.cro_documents
   where booking_id = b.id and size_group = v_group and status = 'Issued' and voided_at is null
     and (p_depot is null or depot_id = p_depot)
   order by version desc limit 1;
  if not found then raise exception 'No live CRO on % for %', b.booking_ref, v_group; end if;
  if v_cro.valid_until is not null and v_cro.valid_until < p_at::date then
    raise exception 'CRO for % expired on %', b.booking_ref, v_cro.valid_until;
  end if;
  select count(*) into v_open from public.booking_containers
   where booking_id = b.id and size_group = v_group and release_reason is distinct from 'swapped';
  if v_open >= v_cro.qty then raise exception 'All % x % on the CRO are already picked up', v_cro.qty, v_group; end if;

  insert into public.booking_containers (tenant_id, booking_id, container_id, cro_id, size_group, picked_at)
  values (b.tenant_id, b.id, c.id, v_cro.id, v_group, p_at) returning id into v_id;
  insert into public.container_events (tenant_id, container_id, event, event_at, booking_id, depot_id, source)
  values (b.tenant_id, c.id, 'gate_out_depot', p_at, b.id, coalesce(p_depot, v_cro.depot_id), 'staff');
  return v_id;
end $$;
grant execute on function public.kl_pickup_box(uuid, text, uuid, timestamptz) to authenticated;

-- Import bookings: the box is already afloat (loaded abroad under the agent's export), so there is no
-- pickup. Ops attaches it from the manifest / arrival notice (I2), then records discharge on it.
create or replace function public.kl_attach_import_box(p_booking uuid, p_container_no text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; c public.containers%rowtype; v_id uuid;
begin
  if not (public.is_admin() or public.can_write_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found or b.direction <> 'Import' then raise exception 'Not an import booking'; end if;
  select * into c from public.containers where tenant_id = b.tenant_id
     and container_no = upper(regexp_replace(p_container_no, '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Container % is not in the fleet', p_container_no; end if;
  if coalesce(c.fleet_status,'') not in ('on_vessel','in_transshipment') then
    raise exception '% is %, expected on the water', c.container_no, coalesce(c.fleet_status,'not set');
  end if;
  update public.booking_containers set released_at = now(), release_reason = 'handed_to_import'
   where container_id = c.id and released_at is null;
  insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at)
  values (b.tenant_id, b.id, c.id, public.kl_size_group(c.size, c.container_type), now()) returning id into v_id;
  update public.containers set current_booking_id = b.id where id = c.id;
  return v_id;
end $$;
grant execute on function public.kl_attach_import_box(uuid, text) to authenticated;

-- Release a box from a booking when the empty comes back (or it is swapped before gate-in)
create or replace function public.kl_containers_release_on_return() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.event in ('gate_in_depot','cancel_pickup','lease_return') then
    update public.booking_containers set released_at = new.event_at,
           release_reason = case new.event when 'cancel_pickup' then 'swapped' else 'returned' end
     where container_id = new.container_id and released_at is null;
  end if;
  return new;
end $$;
drop trigger if exists kl_containers_release_on_return on public.container_events;
create trigger kl_containers_release_on_return after insert on public.container_events
  for each row execute function public.kl_containers_release_on_return();

-- ---------------------------------------------------------------------------
-- 5. Booking status is derived, never typed. The list (K02) and the portal (P01) show this.
--    Names follow the flow doc: Booked, CRO issued, Empty out, Gated in, BL approved, Sailed, BL released,
--    Arrived, Delivered, Empty returned (Closed is set by the app once invoices are settled). Hold and Cancelled sit on top.
--    BL steps read bls.status = 'Approved' and bls.lifecycle = 'Released'; check these against the live BL module's values.
-- ---------------------------------------------------------------------------
create or replace function public.kl_booking_status(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  with b as (select * from public.bookings where id = p_booking),
  boxes as (
    select bc.container_id, bc.released_at,
           (select e.to_status from public.container_events e
             where e.container_id = bc.container_id and e.booking_id = bc.booking_id and e.cancelled_at is null
             order by e.event_at desc, e.created_at desc limit 1) as st
      from public.booking_containers bc
     where bc.booking_id = p_booking and bc.release_reason is distinct from 'swapped'),
  agg as (
    select count(*) n,
           count(*) filter (where st = 'full_in') at_port,
           count(*) filter (where st in ('on_vessel','in_transshipment')) sailing,
           count(*) filter (where st = 'discharged') arrived,
           count(*) filter (where st = 'full_out') delivered,
           count(*) filter (where released_at is not null) back
      from boxes),
  hbl as (
    select bool_or(status = 'Approved') approved, bool_or(lifecycle = 'Released') released
      from public.bls where booking_id = p_booking and role = 'House' and cancelled_at is null),
  s as (
    select b.*, a.*, h.approved, h.released, case
      when a.n = 0 and exists (select 1 from public.cro_documents c where c.booking_id = b.id and c.status = 'Issued' and c.voided_at is null) then 'CRO issued'
      when a.n = 0 then 'Booked'
      when a.back = a.n then 'Empty returned'
      when a.delivered > 0 then 'Delivered'
      when a.arrived > 0 then 'Arrived'
      when a.sailing > 0 and coalesce(h.released, false) then 'BL released'
      when a.sailing > 0 then 'Sailed'
      when a.at_port = a.n and coalesce(h.approved, false) then 'BL approved'
      when a.at_port = a.n then 'Gated in'
      else 'Empty out' end as box_status
    from b, agg a, hbl h)
  select case when s.cancelled or s.voided then 'Cancelled' when s.hold_reason is not null then 'Hold' else s.box_status end from s $$;
grant execute on function public.kl_booking_status(uuid) to authenticated;
