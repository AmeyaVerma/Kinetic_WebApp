-- 1011  P10  K11 Box balance and leasing (Kinetic only, Admin only)
--
-- Shortfall by port for the next 14 days (available + due back - booked out), empty repositioning recorded as depot
-- moves on each box (decision 4: no booking, no number), and leases in and out. Lease rates, slot cost and the cost of a
-- move are money that only kl_sees_profit() (Admin) sees: the tables are readable only by Admin and every write goes
-- through an Admin-only function. Nothing here runs for RKS or Fedrex (kl_on() / kl_tenant()).
-- Needs 1000 (kl_on), 1001 (container_hire_costs, kl_sees_profit), 1002 (fleet status, events), 1004 (booking boxes).
-- Whole-row reads checked: no function in 0001-0942 or 1000-1010 reads kl_leases / kl_empty_moves (new tables).

begin;

-- ---------------------------------------------------------------------------
-- 1. Two box moves for empty repositioning. Admin only, never on a booking.
-- ---------------------------------------------------------------------------
insert into public.container_status_transitions (from_status, event, to_status, admin_only, needs_booking, label) values
 ('available', 'repo_out', 'on_vessel', true, false, 'Empty repositioning: sailed'),
 ('on_vessel', 'repo_in',  'available', true, false, 'Empty repositioning: arrived')
on conflict (from_status, event) do nothing;

-- A repositioning move never carries a booking, and repo_in applies only to a box that sailed empty on a recorded move.
create or replace function public.kl_repo_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.event in ('repo_out', 'repo_in') then
    if new.booking_id is not null then raise exception 'An empty move is not on a booking'; end if;
    if new.event = 'repo_in' and not exists (
         select 1 from public.kl_empty_move_boxes mb join public.kl_empty_moves m on m.id = mb.move_id
          where mb.container_id = new.container_id and m.status = 'sailed' and mb.arrived_at is null) then
      raise exception 'This box is not on an empty move that sailed';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Tables (Admin read only; writes through the functions below)
-- ---------------------------------------------------------------------------
create table if not exists public.kl_empty_moves (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  from_port       text not null,
  to_port         text not null check (lower(to_port) <> lower(from_port)),
  size_group      text,
  carrier         text,
  vessel          text,
  voyage          text,
  planned_sail_on date,
  eta             date,
  sailed_at       timestamptz,
  arrived_at      timestamptz,
  status          text not null default 'planned' check (status in ('planned', 'sailed', 'arrived', 'cancelled')),
  slot_cost_per_box numeric check (slot_cost_per_box is null or slot_cost_per_box >= 0),
  slot_currency   text,
  fx_rate         numeric check (fx_rate is null or fx_rate > 0),   -- typed by the Admin (staff never enter rates)
  local_cost_inr  numeric check (local_cost_inr is null or local_cost_inr >= 0),   -- depot and haulage
  note            text,
  cancel_reason   text,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now()
);
create table if not exists public.kl_empty_move_boxes (
  move_id      uuid not null references public.kl_empty_moves(id) on delete cascade,
  container_id uuid not null references public.containers(id),
  tenant_id    uuid not null,
  sailed_at    timestamptz,
  arrived_at   timestamptz,
  primary key (move_id, container_id)
);

create table if not exists public.kl_leases (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  ref           text not null,
  direction     text not null check (direction in ('in', 'out')),
  counterparty  text not null,
  size_group    text,
  boxes_agreed  integer check (boxes_agreed is null or boxes_agreed > 0),
  per_diem      numeric check (per_diem is null or per_diem >= 0),
  currency      text not null default 'USD',
  start_date    date not null,
  end_date      date,
  port          text,                      -- where boxes go out or come back
  status        text not null default 'active' check (status in ('active', 'ended')),
  ended_at      timestamptz,
  end_reason    text,
  note          text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (tenant_id, ref),
  check (end_date is null or end_date >= start_date)
);
create table if not exists public.kl_lease_boxes (
  lease_id     uuid not null references public.kl_leases(id) on delete cascade,
  container_id uuid not null references public.containers(id),
  tenant_id    uuid not null,
  on_at        timestamptz not null,
  off_at       timestamptz,
  primary key (lease_id, container_id)
);
create unique index if not exists kl_lease_boxes_one_open on public.kl_lease_boxes (container_id) where off_at is null;
create unique index if not exists kl_empty_move_boxes_one_open on public.kl_empty_move_boxes (container_id) where arrived_at is null;

do $$
declare t text;
begin
  foreach t in array array['kl_empty_moves', 'kl_empty_move_boxes', 'kl_leases', 'kl_lease_boxes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "kl admin read" on public.%I', t);
    execute format('create policy "kl admin read" on public.%I for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()))', t);
  end loop;
end $$;

drop trigger if exists kl_repo_guard on public.container_events;
create trigger kl_repo_guard before insert on public.container_events for each row execute function public.kl_repo_guard();

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
create or replace function public.kl_admin_check() returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.kl_on() or not public.kl_sees_profit() then
    raise exception 'Box balance and leasing are for Kinetic Admin only' using errcode = '42501';
  end if;
end $$;

-- A booking's box size as the fleet groups it: '20GP', '40HC' ... (container_type may hold '40HC' or only 'HC').
create or replace function public.kl_booking_size_group(p_size text, p_type text) returns text language sql immutable as $$
  select case when upper(coalesce(p_type, '')) ~ '^\s*\d'
              then regexp_replace(upper(p_type), '[^0-9A-Z]', '', 'g')
              else public.kl_size_group(p_size, p_type) end $$;

create or replace function public.kl_box_port(c public.containers) returns text language sql stable as $$
  select coalesce(nullif(trim(c.current_port), ''), nullif(trim(c.port), ''), '—') $$;

create or replace function public.kl_container_by_no(p_no text) returns public.containers
language plpgsql stable security definer set search_path to 'public' as $$
declare c public.containers%rowtype;
begin
  select * into c from public.containers
   where tenant_id = public.auth_tenant_id() and upper(replace(container_no, ' ', '')) = upper(replace(coalesce(p_no, ''), ' ', ''));
  if not found then raise exception 'Box % is not in the fleet', p_no; end if;
  return c;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Plan: box balance by port and size for the next p_days
-- ---------------------------------------------------------------------------
-- available  = boxes available (empty, sound) at the port today
-- due_back   = boxes expected back empty at the port within p_days: empties waiting survey, import boxes discharged or
--              with the consignee at that port, empty moves sailing to it with an ETA in the window, boxes leased out
--              whose lease ends in the window (lease port)
-- booked_out = boxes still to be picked up for NVOCC bookings loading at the port with an ETD in the window
create or replace function public.kl_box_balance(p_days integer default 14)
returns table (port text, size_group text, available integer, due_back integer, booked_out integer, balance integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_to date := current_date + greatest(coalesce(p_days, 14), 1);
begin
  perform public.kl_admin_check();
  return query
  with box as (
    select public.kl_box_port(c) p, public.kl_size_group(c.size, c.container_type) sg, c.fleet_status fs, c.current_booking_id bk, c.id
      from public.containers c where c.tenant_id = public.auth_tenant_id()
  ), avail as (
    select b.p, b.sg, count(*)::int n from box b where b.fs = 'available' group by 1, 2
  ), back as (
    select x.p, x.sg, count(*)::int n from (
      select b.p, b.sg from box b where b.fs = 'empty_returned'
      union all
      select coalesce(nullif(trim(bk.pod), ''), b.p), b.sg from box b join public.bookings bk on bk.id = b.bk
       where b.fs in ('discharged', 'full_out') and bk.direction = 'Import'
      union all
      select m.to_port, b.sg from public.kl_empty_moves m join public.kl_empty_move_boxes mb on mb.move_id = m.id join box b on b.id = mb.container_id
       where m.tenant_id = public.auth_tenant_id() and m.status = 'sailed' and mb.arrived_at is null and coalesce(m.eta, current_date) <= v_to
      union all
      select coalesce(nullif(trim(l.port), ''), b.p), b.sg from public.kl_leases l join public.kl_lease_boxes lb on lb.lease_id = l.id join box b on b.id = lb.container_id
       where l.tenant_id = public.auth_tenant_id() and l.direction = 'out' and lb.off_at is null and l.end_date is not null and l.end_date <= v_to
    ) x group by 1, 2
  ), need as (
    select coalesce(nullif(trim(bk.pol), ''), '—') p, public.kl_booking_size_group(bk.size_of_container, bk.container_type) sg,
           sum(greatest(coalesce(nullif(bk.container_qty, 0), nullif(substring(coalesce(bk.number_of_containers, '') from '\d+'), '')::int, 0)
             - (select count(*) from public.booking_containers bc where bc.booking_id = bk.id and bc.picked_at is not null
                  and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')), 0))::int n
      from public.bookings bk
     where bk.tenant_id = public.auth_tenant_id() and bk.module = 'nvocc' and bk.direction = 'Export'
       and not coalesce(bk.cancelled, false) and not coalesce(bk.voided, false)
       and bk.etd between current_date and v_to
     group by 1, 2
  ), keys as (
    select a.p, a.sg from avail a union select k.p, k.sg from back k union select n.p, n.sg from need n
  )
  select k.p, k.sg, coalesce(a.n, 0), coalesce(bb.n, 0), coalesce(n.n, 0), coalesce(a.n, 0) + coalesce(bb.n, 0) - coalesce(n.n, 0)
    from keys k left join avail a on a.p = k.p and a.sg = k.sg left join back bb on bb.p = k.p and bb.sg = k.sg left join need n on n.p = k.p and n.sg = k.sg
   where k.p <> '—' or coalesce(n.n, 0) > 0
   order by k.p, k.sg;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Empty moves (no booking, no number)
-- ---------------------------------------------------------------------------
create or replace function public.kl_empty_move_create(p_from text, p_to text, p_container_nos text[], p_carrier text default null,
       p_vessel text default null, p_voyage text default null, p_sail_on date default null, p_eta date default null,
       p_slot_cost numeric default null, p_slot_currency text default null, p_fx_rate numeric default null,
       p_local_cost_inr numeric default null, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_no text; c public.containers%rowtype; v_groups text[] := '{}';
begin
  perform public.kl_admin_check();
  if coalesce(trim(p_from), '') = '' or coalesce(trim(p_to), '') = '' then raise exception 'Choose the port the boxes leave and the port they go to'; end if;
  if lower(trim(p_from)) = lower(trim(p_to)) then raise exception 'The two ports must be different'; end if;
  if coalesce(array_length(p_container_nos, 1), 0) = 0 then raise exception 'Add the boxes that move'; end if;
  insert into public.kl_empty_moves (tenant_id, from_port, to_port, carrier, vessel, voyage, planned_sail_on, eta, slot_cost_per_box,
                                     slot_currency, fx_rate, local_cost_inr, note)
  values (public.auth_tenant_id(), trim(p_from), trim(p_to), nullif(trim(p_carrier), ''), nullif(trim(p_vessel), ''), nullif(trim(p_voyage), ''),
          p_sail_on, p_eta, p_slot_cost, nullif(upper(trim(p_slot_currency)), ''), p_fx_rate, p_local_cost_inr, nullif(trim(p_note), ''))
  returning id into v_id;
  foreach v_no in array p_container_nos loop
    c := public.kl_container_by_no(v_no);
    if c.fleet_status is distinct from 'available' then raise exception 'Box % is not available (it is %)', c.container_no, coalesce(c.fleet_status, 'new'); end if;
    if lower(public.kl_box_port(c)) <> lower(trim(p_from)) then raise exception 'Box % is at %, not %', c.container_no, public.kl_box_port(c), p_from; end if;
    if exists (select 1 from public.kl_empty_move_boxes mb join public.kl_empty_moves m on m.id = mb.move_id
                where mb.container_id = c.id and mb.arrived_at is null and m.status in ('planned', 'sailed')) then
      raise exception 'Box % is already on an empty move', c.container_no;
    end if;
    insert into public.kl_empty_move_boxes (move_id, container_id, tenant_id) values (v_id, c.id, c.tenant_id) on conflict do nothing;
    v_groups := array_append(v_groups, public.kl_size_group(c.size, c.container_type));
  end loop;
  update public.kl_empty_moves set size_group = (select string_agg(distinct g, ', ') from unnest(v_groups) g) where id = v_id;
  return v_id;
end $$;

create or replace function public.kl_empty_move_sail(p_move uuid, p_sailed_at timestamptz) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m public.kl_empty_moves%rowtype; r record;
begin
  perform public.kl_admin_check();
  select * into m from public.kl_empty_moves where id = p_move and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Empty move not found'; end if;
  if m.status <> 'planned' then raise exception 'This move has already sailed or ended'; end if;
  if p_sailed_at is null then raise exception 'Enter when it sailed'; end if;
  for r in select mb.container_id from public.kl_empty_move_boxes mb where mb.move_id = m.id loop
    insert into public.container_events (container_id, event, event_at, port, vessel, voyage, note)
    values (r.container_id, 'repo_out', p_sailed_at, m.from_port, m.vessel, m.voyage, 'Empty repositioning to ' || m.to_port);
  end loop;
  update public.kl_empty_move_boxes set sailed_at = p_sailed_at where move_id = m.id;
  update public.kl_empty_moves set status = 'sailed', sailed_at = p_sailed_at where id = m.id;
end $$;

create or replace function public.kl_empty_move_arrive(p_move uuid, p_arrived_at timestamptz, p_depot_name text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m public.kl_empty_moves%rowtype; r record; v_depot uuid;
begin
  perform public.kl_admin_check();
  select * into m from public.kl_empty_moves where id = p_move and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Empty move not found'; end if;
  if m.status <> 'sailed' then raise exception 'Only a move that sailed can arrive'; end if;
  if p_arrived_at is null or p_arrived_at < m.sailed_at then raise exception 'The arrival must be after the sailing'; end if;
  if coalesce(trim(p_depot_name), '') <> '' then
    select id into v_depot from public.empty_depots where tenant_id = public.auth_tenant_id() and lower(name) = lower(trim(p_depot_name)) limit 1;
  end if;
  for r in select mb.container_id from public.kl_empty_move_boxes mb where mb.move_id = m.id and mb.arrived_at is null loop
    insert into public.container_events (container_id, event, event_at, port, depot_id, note)
    values (r.container_id, 'repo_in', p_arrived_at, m.to_port, v_depot, 'Empty repositioning from ' || m.from_port);
    update public.kl_empty_move_boxes set arrived_at = p_arrived_at where move_id = m.id and container_id = r.container_id;
  end loop;
  update public.kl_empty_moves set status = 'arrived', arrived_at = p_arrived_at where id = m.id;
end $$;

create or replace function public.kl_empty_move_cancel(p_move uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.kl_admin_check();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  update public.kl_empty_moves set status = 'cancelled', cancel_reason = trim(p_reason)
   where id = p_move and tenant_id = public.auth_tenant_id() and status = 'planned';
  if not found then raise exception 'Only a planned move can be cancelled; a move that sailed is undone by cancelling its box moves'; end if;
  update public.kl_empty_move_boxes set arrived_at = now() where move_id = p_move and arrived_at is null;   -- frees the boxes
end $$;

create or replace function public.kl_empty_moves_list()
returns table (id uuid, from_port text, to_port text, size_group text, boxes integer, box_nos text[], carrier text, vessel text, voyage text,
               planned_sail_on date, eta date, sailed_at timestamptz, arrived_at timestamptz, status text,
               slot_cost_per_box numeric, slot_currency text, fx_rate numeric, local_cost_inr numeric, cost_inr numeric, note text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_admin_check();
  return query
  select m.id, m.from_port, m.to_port, m.size_group, count(mb.container_id)::int, array_agg(c.container_no order by c.container_no) filter (where c.id is not null),
         m.carrier, m.vessel, m.voyage, m.planned_sail_on, m.eta, m.sailed_at, m.arrived_at, m.status,
         m.slot_cost_per_box, m.slot_currency, m.fx_rate, m.local_cost_inr,
         round(coalesce(m.slot_cost_per_box * count(mb.container_id) * case when coalesce(m.slot_currency, 'INR') = 'INR' then 1 else m.fx_rate end, 0)
               + coalesce(m.local_cost_inr, 0), 2),
         m.note, m.created_at
    from public.kl_empty_moves m
    left join public.kl_empty_move_boxes mb on mb.move_id = m.id
    left join public.containers c on c.id = mb.container_id
   where m.tenant_id = public.auth_tenant_id()
   group by m.id
   order by (m.status in ('planned', 'sailed')) desc, coalesce(m.sailed_at, m.created_at) desc
   limit 200;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Leases in and out
-- ---------------------------------------------------------------------------
create or replace function public.kl_lease_save(p_id uuid, p_direction text, p_counterparty text, p_size_group text, p_boxes integer,
       p_per_diem numeric, p_currency text, p_start date, p_end date, p_port text, p_note text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid := p_id; v_ref text; v_n integer;
begin
  perform public.kl_admin_check();
  if p_direction not in ('in', 'out') then raise exception 'A lease is in or out'; end if;
  if coalesce(trim(p_counterparty), '') = '' then raise exception 'Who is the lease with?'; end if;
  if p_start is null then raise exception 'Enter the start date'; end if;
  if p_end is not null and p_end < p_start then raise exception 'The end date is before the start'; end if;
  if p_per_diem is not null and p_per_diem < 0 then raise exception 'The per diem cannot be negative'; end if;
  if v_id is null then
    select coalesce(max(substring(ref from '(\d+)$')::int), 0) + 1 into v_n from public.kl_leases
     where tenant_id = public.auth_tenant_id() and direction = p_direction;
    v_ref := 'KL-' || case p_direction when 'in' then 'LI' else 'LO' end || '-' || lpad(v_n::text, 3, '0');
    insert into public.kl_leases (tenant_id, ref, direction, counterparty, size_group, boxes_agreed, per_diem, currency, start_date, end_date, port, note)
    values (public.auth_tenant_id(), v_ref, p_direction, trim(p_counterparty), nullif(upper(trim(p_size_group)), ''), p_boxes, p_per_diem,
            coalesce(nullif(upper(trim(p_currency)), ''), 'USD'), p_start, p_end, nullif(trim(p_port), ''), nullif(trim(p_note), ''))
    returning id into v_id;
  else
    update public.kl_leases set counterparty = trim(p_counterparty), size_group = nullif(upper(trim(p_size_group)), ''), boxes_agreed = p_boxes,
           per_diem = p_per_diem, currency = coalesce(nullif(upper(trim(p_currency)), ''), currency), start_date = p_start, end_date = p_end,
           port = nullif(trim(p_port), ''), note = nullif(trim(p_note), '')
     where id = v_id and tenant_id = public.auth_tenant_id() and status = 'active' and direction = p_direction;
    if not found then raise exception 'Only an active lease can be changed'; end if;
    -- the lease cost on each box on hire follows the lease
    update public.container_hire_costs h set per_diem = p_per_diem, currency = coalesce(nullif(upper(trim(p_currency)), ''), h.currency),
           lessor = trim(p_counterparty), updated_at = now()
      from public.kl_lease_boxes lb
     where lb.lease_id = v_id and lb.off_at is null and h.container_id = lb.container_id and p_direction = 'in';
  end if;
  return v_id;
end $$;

-- Lease in: put a box on hire (it joins the fleet; a new number is added to the fleet master here).
-- Lease out: hand an available box to the lessee.
create or replace function public.kl_lease_add_box(p_lease uuid, p_container_no text, p_at timestamptz, p_size text default null,
       p_type text default null, p_depot_name text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l public.kl_leases%rowtype; c public.containers%rowtype; v_no text := upper(replace(coalesce(p_container_no, ''), ' ', '')); v_depot uuid;
begin
  perform public.kl_admin_check();
  select * into l from public.kl_leases where id = p_lease and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Lease not found'; end if;
  if l.status <> 'active' then raise exception 'This lease has ended'; end if;
  if p_at is null then raise exception 'Enter the date'; end if;
  if l.boxes_agreed is not null and (select count(*) from public.kl_lease_boxes where lease_id = l.id and off_at is null) >= l.boxes_agreed then
    raise exception 'The lease is for % boxes and all are on it', l.boxes_agreed;
  end if;
  if coalesce(trim(p_depot_name), '') <> '' then
    select id into v_depot from public.empty_depots where tenant_id = l.tenant_id and lower(name) = lower(trim(p_depot_name)) limit 1;
  end if;
  select * into c from public.containers where tenant_id = l.tenant_id and upper(replace(container_no, ' ', '')) = v_no;
  if l.direction = 'in' then
    if not found then
      if coalesce(trim(p_size), '') = '' then raise exception 'Box % is new: give its size and type', v_no; end if;
      insert into public.containers (tenant_id, container_no, size, container_type, port, owner, hire_status)
      values (l.tenant_id, v_no, trim(p_size), nullif(upper(trim(p_type)), ''), l.port, l.counterparty, 'Leased in')
      returning * into c;
    end if;
    if coalesce(c.fleet_status, 'new') <> 'new' then raise exception 'Box % is already in the fleet (%)', v_no, c.fleet_status; end if;
    insert into public.container_events (container_id, event, event_at, port, depot_id, note)
    values (c.id, 'on_hire', p_at, l.port, v_depot, 'Leased in ' || l.ref);
    insert into public.container_hire_costs (container_id, tenant_id, lessor, per_diem, currency, lease_ref, on_hire_date)
    values (c.id, l.tenant_id, l.counterparty, l.per_diem, l.currency, l.ref, p_at::date)
    on conflict (container_id) do update set lessor = excluded.lessor, per_diem = excluded.per_diem, currency = excluded.currency,
      lease_ref = excluded.lease_ref, on_hire_date = excluded.on_hire_date, off_hire_date = null, updated_at = now();
  else
    if not found then raise exception 'Box % is not in the fleet', v_no; end if;
    if c.fleet_status is distinct from 'available' then raise exception 'Box % is not available (it is %)', v_no, coalesce(c.fleet_status, 'new'); end if;
    insert into public.container_events (container_id, event, event_at, port, note)
    values (c.id, 'lease_out', p_at, coalesce(l.port, c.current_port), 'Leased out ' || l.ref || ' to ' || l.counterparty);
  end if;
  insert into public.kl_lease_boxes (lease_id, container_id, tenant_id, on_at) values (l.id, c.id, l.tenant_id, p_at);
end $$;

-- Lease in: off-hire the box (back to the lessor). Lease out: the box comes back empty (survey next).
create or replace function public.kl_lease_remove_box(p_lease uuid, p_container_no text, p_at timestamptz, p_depot_name text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l public.kl_leases%rowtype; c public.containers%rowtype; v_depot uuid;
begin
  perform public.kl_admin_check();
  select * into l from public.kl_leases where id = p_lease and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Lease not found'; end if;
  c := public.kl_container_by_no(p_container_no);
  if not exists (select 1 from public.kl_lease_boxes where lease_id = l.id and container_id = c.id and off_at is null) then
    raise exception 'Box % is not on this lease', c.container_no;
  end if;
  if p_at is null then raise exception 'Enter the date'; end if;
  if coalesce(trim(p_depot_name), '') <> '' then
    select id into v_depot from public.empty_depots where tenant_id = l.tenant_id and lower(name) = lower(trim(p_depot_name)) limit 1;
  end if;
  if l.direction = 'in' then
    if c.fleet_status not in ('available', 'damaged', 'empty_returned') then
      raise exception 'Box % is % and cannot be off-hired; it must be back empty first', c.container_no, c.fleet_status;
    end if;
    insert into public.container_events (container_id, event, event_at, port, note) values (c.id, 'off_hire', p_at, l.port, 'Off-hired ' || l.ref);
    update public.container_hire_costs set off_hire_date = p_at::date, updated_at = now() where container_id = c.id;
  else
    insert into public.container_events (container_id, event, event_at, port, depot_id, note)
    values (c.id, 'lease_return', p_at, coalesce(l.port, c.current_port), v_depot, 'Back from lease ' || l.ref);
  end if;
  update public.kl_lease_boxes set off_at = p_at where lease_id = l.id and container_id = c.id and off_at is null;
end $$;

create or replace function public.kl_lease_end(p_lease uuid, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.kl_admin_check();
  if exists (select 1 from public.kl_lease_boxes where lease_id = p_lease and off_at is null) then
    raise exception 'Some boxes are still on this lease. Take them off first.';
  end if;
  update public.kl_leases set status = 'ended', ended_at = now(), end_reason = nullif(trim(p_reason), '')
   where id = p_lease and tenant_id = public.auth_tenant_id() and status = 'active';
  if not found then raise exception 'Lease not found or already ended'; end if;
end $$;

create or replace function public.kl_leases_list()
returns table (id uuid, ref text, direction text, counterparty text, size_group text, boxes_agreed integer, boxes_now integer, box_nos text[],
               per_diem numeric, currency text, start_date date, end_date date, port text, status text, ended_at timestamptz, note text,
               cost_to_date numeric)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_admin_check();
  return query
  select l.id, l.ref, l.direction, l.counterparty, l.size_group, l.boxes_agreed,
         count(lb.container_id) filter (where lb.off_at is null)::int,
         array_agg(c.container_no order by c.container_no) filter (where lb.off_at is null),
         l.per_diem, l.currency, l.start_date, l.end_date, l.port, l.status, l.ended_at, l.note,
         -- days on hire per box so far x per diem (lease in = Kinetic pays; lease out = Kinetic earns)
         round(coalesce(l.per_diem, 0) * coalesce(sum(greatest(ceil(extract(epoch from (coalesce(lb.off_at, now()) - lb.on_at)) / 86400.0), 1)), 0), 2)
    from public.kl_leases l
    left join public.kl_lease_boxes lb on lb.lease_id = l.id
    left join public.containers c on c.id = lb.container_id
   where l.tenant_id = public.auth_tenant_id()
   group by l.id
   order by (l.status = 'active') desc, l.direction, l.ref desc;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['kl_admin_check()', 'kl_box_balance(integer)',
    'kl_empty_move_create(text, text, text[], text, text, text, date, date, numeric, text, numeric, numeric, text)',
    'kl_empty_move_sail(uuid, timestamptz)', 'kl_empty_move_arrive(uuid, timestamptz, text)', 'kl_empty_move_cancel(uuid, text)', 'kl_empty_moves_list()',
    'kl_lease_save(uuid, text, text, text, integer, numeric, text, date, date, text, text)',
    'kl_lease_add_box(uuid, text, timestamptz, text, text, text)', 'kl_lease_remove_box(uuid, text, timestamptz, text)', 'kl_lease_end(uuid, text)',
    'kl_leases_list()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.kl_container_by_no(text) from public, anon, authenticated;
  revoke all on function public.kl_repo_guard() from public, anon, authenticated;
end $$;

commit;
