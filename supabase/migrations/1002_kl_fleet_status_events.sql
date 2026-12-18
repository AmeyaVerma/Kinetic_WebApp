-- 1002  Kinetic NVOCC (P2): fleet status and container events. Screens K08 Fleet, K09 Box detail, K10 Depot moves, P03.
-- Adapted from the pack draft sql/002 against main (containers as last altered in 0262, empty_depots 0101, iso6346_valid 0222).
-- Needs 1000. Kinetic only: the event triggers refuse a box whose company does not have kinetic_rules on.
-- NOT applied anywhere. Proof: 1002_proof.sql. The live boxes get a status only through 1003 (preview, update commented).
--
-- Idea: a box's status is never typed. Every move is a row in container_events; a trigger checks
-- the move against container_status_transitions and then updates containers.fleet_status.
-- The live containers.status column (values today: AVAILABLE, Gate In Empty, Gate In Full,
-- Loaded Full, Pickup by Shipper, UNDER REPAIRE, null) is kept in step for old screens; see 009.

create extension if not exists btree_gist with schema extensions;  -- used by 1005 (D&D billing, no overlap)

-- ---------------------------------------------------------------------------
-- 1. New columns on containers
-- ---------------------------------------------------------------------------
alter table public.containers
  add column if not exists fleet_status text,
  add column if not exists held_from_status text,
  add column if not exists current_booking_id uuid references public.bookings(id),
  add column if not exists current_port text,
  add column if not exists current_depot_id uuid references public.empty_depots(id),
  add column if not exists current_agent_id uuid references public.agents(id),
  add column if not exists last_event_at timestamptz,
  add column if not exists pti_valid_until date;           -- reefer pre-trip inspection

do $$ begin
  alter table public.containers add constraint containers_fleet_status_chk check (fleet_status is null or fleet_status in
   ('available','empty_out','full_in','on_vessel','in_transshipment','discharged','full_out',
    'empty_returned','damaged','off_hire','total_loss','hold','leased_out'));
exception when duplicate_object or duplicate_table then null; end $$;

-- Display groups used by the Fleet tiles (K08) and the agent portal (P03)
create or replace function public.kl_fleet_group(p_status text) returns text language sql immutable as $$
  select case
    when p_status = 'available' then 'Available'
    when p_status in ('empty_out','full_out') then 'Out with customer'
    when p_status in ('full_in','discharged') then 'Laden at port'
    when p_status in ('on_vessel','in_transshipment') then 'On water'
    when p_status in ('empty_returned','damaged') then 'M&R'
    when p_status = 'hold' then 'On hold'
    when p_status = 'leased_out' then 'Leased out'
    when p_status in ('off_hire','total_loss') then 'Out of fleet'
    else 'Unknown' end $$;

-- Equipment class drives which D&D tariff applies (004)
create or replace function public.kl_equipment_class(p_type text) returns text language sql immutable as $$
  select case when upper(coalesce(p_type,'')) in ('REF','RF','RH','OT','FR','FL','PL','TK') then 'special' else 'standard' end $$;

-- ISO 6346 check digit on new or renamed Kinetic boxes (live function iso6346_valid)
create or replace function public.kl_containers_iso_check() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.kl_tenant(new.tenant_id) and not public.iso6346_valid(new.container_no) then
    raise exception 'Container number % fails the ISO 6346 check digit', new.container_no using errcode = '22023';
  end if;
  if public.kl_tenant(new.tenant_id) then new.container_no := upper(regexp_replace(new.container_no, '[^A-Za-z0-9]', '', 'g')); end if;
  return new;
end $$;
drop trigger if exists kl_containers_iso_check on public.containers;
create trigger kl_containers_iso_check before insert or update of container_no on public.containers
  for each row execute function public.kl_containers_iso_check();

-- ---------------------------------------------------------------------------
-- 2. Allowed moves
-- ---------------------------------------------------------------------------
create table if not exists public.container_status_transitions (
  from_status text not null,          -- '*' = from any status
  event       text not null,
  to_status   text,                   -- null = go back to held_from_status (release_hold)
  admin_only  boolean not null default false,
  needs_booking boolean not null default false,
  label       text not null,
  primary key (from_status, event)
);
insert into public.container_status_transitions (from_status, event, to_status, admin_only, needs_booking, label) values
 ('new',              'on_hire',        'available',        true,  false, 'On-hire (box joins the fleet)'),
 ('available',        'gate_out_depot', 'empty_out',        false, true,  'Empty picked up from depot'),
 ('empty_out',        'cancel_pickup',  'empty_returned',   false, false, 'Pickup cancelled, empty back'),
 ('empty_out',        'gate_in_port',   'full_in',          false, true,  'Full gated in at port'),
 ('full_in',          'load',           'on_vessel',        false, true,  'Loaded on vessel'),
 ('on_vessel',        'ts_discharge',   'in_transshipment', false, true,  'Discharged at transshipment port'),
 ('in_transshipment', 'ts_load',        'on_vessel',        false, true,  'Loaded on connecting vessel'),
 ('on_vessel',        'discharge',      'discharged',       false, true,  'Discharged at POD'),
 ('discharged',       'gate_out_port',  'full_out',         false, true,  'Full delivered to consignee'),
 ('full_out',         'gate_in_depot',  'empty_returned',   false, false, 'Empty returned to depot'),
 ('discharged',       'gate_in_depot',  'empty_returned',   false, false, 'Empty repositioned box into depot'),
 ('empty_returned',   'survey_sound',   'available',        false, false, 'Survey: sound'),
 ('empty_returned',   'survey_damaged', 'damaged',          false, false, 'Survey: damaged, to M&R'),
 ('damaged',          'repair_passed',  'available',        false, false, 'Repair passed'),
 ('available',        'lease_out',      'leased_out',       true,  false, 'Leased out'),
 ('leased_out',       'lease_return',   'empty_returned',   true,  false, 'Lease return'),
 ('available',        'off_hire',       'off_hire',         true,  false, 'Off-hire'),
 ('damaged',          'off_hire',       'off_hire',         true,  false, 'Off-hire'),
 ('empty_returned',   'off_hire',       'off_hire',         true,  false, 'Off-hire'),
 ('*',                'total_loss',     'total_loss',       true,  false, 'Total loss'),
 ('*',                'hold',           'hold',             true,  false, 'Put on hold (customs, legal or claim)'),
 ('hold',             'release_hold',   null,               true,  false, 'Release hold')
on conflict (from_status, event) do nothing;
alter table public.container_status_transitions enable row level security;
drop policy if exists "transitions read" on public.container_status_transitions;
create policy "transitions read" on public.container_status_transitions for select to authenticated using (auth.uid() is not null);
revoke all on public.container_status_transitions from anon;
grant select on public.container_status_transitions to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Events
-- ---------------------------------------------------------------------------
create table if not exists public.container_events (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  container_id  uuid not null references public.containers(id),
  event         text not null,
  from_status   text,               -- set by trigger
  to_status     text,               -- set by trigger
  event_at      timestamptz not null,   -- when it happened (gate time), not when typed
  booking_id    uuid references public.bookings(id),
  port          text,
  depot_id      uuid references public.empty_depots(id),
  agent_id      uuid references public.agents(id),
  vessel        text,
  voyage        text,
  source        text not null default 'staff' check (source in ('staff','agent_portal','depot_email','import','system')),
  recorded_by   uuid default auth.uid(),
  note          text,
  cancelled_at  timestamptz,
  cancelled_by  uuid,
  cancel_reason text,
  created_at    timestamptz not null default now()
);
create index if not exists container_events_box_idx on public.container_events (container_id, event_at desc) where cancelled_at is null;
create index if not exists container_events_booking_idx on public.container_events (booking_id) where cancelled_at is null;

create or replace function public.kl_container_events_check() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  c public.containers%rowtype;
  t public.container_status_transitions%rowtype;
  v_from text;
  v_last timestamptz;
begin
  select * into c from public.containers where id = new.container_id for update;
  if not found then raise exception 'No such container'; end if;
  new.tenant_id := c.tenant_id;
  if not public.kl_tenant(c.tenant_id) then raise exception 'Box moves are a Kinetic feature' using errcode = '42501'; end if;
  v_from := coalesce(c.fleet_status, 'new');

  select * into t from public.container_status_transitions
   where event = new.event and from_status in (v_from, '*')
     -- '*' rows (hold, total_loss) never apply to a box already in that status, or to a box already written off
     and not (from_status = '*' and (v_from = to_status or v_from in ('total_loss', 'new')))
   order by (from_status = '*')            -- exact match wins over '*'
   limit 1;
  if not found then
    raise exception '% is not allowed while % is %', new.event, c.container_no, v_from using errcode = 'P0001';
  end if;
  if t.admin_only and not public.is_admin() then
    raise exception 'Only Admin can record %', new.event using errcode = '42501';
  end if;
  if t.needs_booking and new.booking_id is null then
    new.booking_id := c.current_booking_id;
    if new.booking_id is null then raise exception '% needs a booking', new.event; end if;
  end if;
  if new.event_at > now() + interval '1 hour' then
    raise exception 'Event time is in the future';
  end if;
  select max(event_at) into v_last from public.container_events
   where container_id = new.container_id and cancelled_at is null;
  if v_last is not null and new.event_at < v_last then
    raise exception 'Event time is before the last recorded move (%). Cancel the last move first if it was wrong.', v_last;
  end if;

  new.from_status := v_from;
  new.to_status := case when new.event = 'release_hold' then c.held_from_status else t.to_status end;
  if new.to_status is null then raise exception 'Hold has no status to go back to'; end if;
  return new;
end $$;

create or replace function public.kl_container_events_apply() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  update public.containers c set
    fleet_status       = new.to_status,
    held_from_status   = case when new.event = 'hold' then new.from_status when new.event = 'release_hold' then null else c.held_from_status end,
    current_booking_id = case
                           when new.event = 'gate_out_depot' then new.booking_id
                           when new.to_status in ('empty_returned','available','off_hire','total_loss','leased_out') then null
                           else c.current_booking_id end,
    current_port       = coalesce(new.port, c.current_port),
    current_depot_id   = case when new.to_status in ('empty_returned','available','damaged') then coalesce(new.depot_id, c.current_depot_id)
                              when new.event = 'gate_out_depot' then null else c.current_depot_id end,
    current_agent_id   = coalesce(new.agent_id, c.current_agent_id),
    last_event_at      = new.event_at,
    status             = public.kl_legacy_status(new.to_status, c.status),
    updated_at         = now()
  where c.id = new.container_id;
  return new;
end $$;

-- Legacy text for the old containers.status column (see 009 for the reverse mapping)
create or replace function public.kl_legacy_status(p_fleet text, p_old text) returns text language sql immutable as $$
  select case p_fleet
    when 'available' then 'AVAILABLE'
    when 'empty_out' then 'Pickup by Shipper'
    when 'full_in' then 'Gate In Full'
    when 'on_vessel' then 'Loaded Full'
    when 'empty_returned' then 'Gate In Empty'
    when 'damaged' then 'UNDER REPAIRE'
    else p_old end $$;

drop trigger if exists kl_container_events_check on public.container_events;
create trigger kl_container_events_check before insert on public.container_events
  for each row execute function public.kl_container_events_check();
drop trigger if exists kl_container_events_apply on public.container_events;
create trigger kl_container_events_apply after insert on public.container_events
  for each row execute function public.kl_container_events_apply();

-- Events are never edited or deleted, only cancelled, and only the last one per box.
create or replace function public.kl_cancel_last_event(p_event_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e public.container_events%rowtype; v_prev timestamptz;
begin
  if not (public.is_admin() or public.can('kl.equipment.use')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is needed'; end if;
  select * into e from public.container_events where id = p_event_id and tenant_id = public.auth_tenant_id() for update;
  if not found or e.cancelled_at is not null then raise exception 'Event not found or already cancelled'; end if;
  if exists (select 1 from public.container_events x where x.container_id = e.container_id and x.cancelled_at is null
              and (x.event_at, x.created_at) > (e.event_at, e.created_at)) then
    raise exception 'Only the latest move on a box can be cancelled';
  end if;
  update public.container_events set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason where id = e.id;
  if e.event = 'gate_out_depot' and to_regclass('public.booking_containers') is not null then   -- the pickup never happened: free the box (table from 1004)
    execute 'update public.booking_containers set released_at = now(), release_reason = ''swapped'' where container_id = $1 and booking_id = $2 and released_at is null' using e.container_id, e.booking_id;
  end if;
  select max(event_at) into v_prev from public.container_events where container_id = e.container_id and cancelled_at is null;
  update public.containers set
    fleet_status = nullif(e.from_status, 'new'),
    held_from_status = case when e.event = 'hold' then null else held_from_status end,
    current_booking_id = case when e.event = 'gate_out_depot' then null else current_booking_id end,
    last_event_at = v_prev,
    status = public.kl_legacy_status(nullif(e.from_status, 'new'), status),
    updated_at = now()
  where id = e.container_id;
end $$;

alter table public.container_events enable row level security;
drop policy if exists "kl events read" on public.container_events;
revoke all on public.container_events from anon;
grant select, insert on public.container_events to authenticated;
create policy "kl events read" on public.container_events for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "kl events insert" on public.container_events;
create policy "kl events insert" on public.container_events for insert to authenticated
  with check (tenant_id = (select public.auth_tenant_id()) and ((select public.is_admin()) or (select public.can('kl.equipment.use'))));
-- No update or delete policy: rows change only through kl_cancel_last_event().
-- Agents and customers never read this table directly; they use the RPCs in 007.

revoke all on function public.kl_cancel_last_event(uuid, text) from public, anon;
grant execute on function public.kl_cancel_last_event(uuid, text) to authenticated;
revoke all on function public.kl_container_events_check() from public, anon, authenticated;
revoke all on function public.kl_container_events_apply() from public, anon, authenticated;
revoke all on function public.kl_containers_iso_check() from public, anon, authenticated;

-- K08 Fleet tiles: counts per group and port, one call (no whole table to the browser). Staff with the fleet tick or Admin.
create or replace function public.kl_fleet_summary() returns table (port text, fleet_group text, boxes bigint)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(c.current_port, ''), nullif(c.port, ''), '—'), public.kl_fleet_group(c.fleet_status), count(*)
    from public.containers c
   where c.tenant_id = public.auth_tenant_id() and public.kl_on() and (public.is_admin() or public.can('kl.fleet.view'))
   group by 1, 2
$$;
revoke all on function public.kl_fleet_summary() from public, anon;
grant execute on function public.kl_fleet_summary() to authenticated;
