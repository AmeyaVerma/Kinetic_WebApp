-- 004  Detention (D&D): tariff, per-box clock, amount, billed-through dates
-- Screens: K13 Free days and D&D, K07 Booking invoices (Raise detention), K09 Container detail, P02 customer box clock
-- DRAFT. Dry-run locally only. Needs btree_gist (created in 002).
--
-- Rules (flow doc "Detention and demurrage"):
--  * Export clock: empty out (gate_out_depot) to full gate-in at port (gate_in_port), per box.
--  * Import clock: discharge to empty return (gate_in_depot), per box (decision 2, 11 Dec:
--    kl_settings.import_dnd_start = 'discharge').
--  * Slabs (decision 2): export slabs start after the box's free days. Import slabs count from
--    discharge on the tariff's standard free days (kl_settings.import_slabs_from = 'standard_free_days'),
--    so extra free days given to a customer do not restart the slabs: with 14 free days on a
--    7-day tariff, the first billed day (day 15) is charged at the 2nd week rate.
--  * Calendar days, start day counted. A roll never changes free days.
--  * The ERP calculates every day; it never bills by itself. Accounts raises it.
--  * No day can be billed twice: billed ranges per box may not overlap (exclusion constraint).

-- ---------------------------------------------------------------------------
-- 1. Tariff master (Admin writes; Admin and Accounts read; staff never see rates)
-- ---------------------------------------------------------------------------
create table if not exists public.dnd_tariffs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id(),
  name            text not null,
  direction       text not null check (direction in ('Export','Import')),
  equipment_class text not null check (equipment_class in ('standard','special')),
  free_days       integer not null check (free_days >= 0),
  currency        text not null default 'USD',
  valid_from      date not null,
  valid_to        date,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);
do $$ begin
  alter table public.dnd_tariffs add constraint dnd_tariffs_no_overlap exclude using gist
    (tenant_id with =, direction with =, equipment_class with =, daterange(valid_from, coalesce(valid_to, 'infinity'::date), '[]') with &&);
exception when duplicate_object or duplicate_table then null; end $$;

create table if not exists public.dnd_tariff_slabs (
  id        uuid primary key default gen_random_uuid(),
  tariff_id uuid not null references public.dnd_tariffs(id) on delete cascade,
  from_day  integer not null check (from_day >= 1),      -- slab day, 1-based, counted after the slab base (see kl_box_clock.slab_base_days)
  to_day    integer,                                     -- null = thereafter
  rate_20   numeric not null check (rate_20 >= 0),
  rate_40   numeric not null check (rate_40 >= 0),
  check (to_day is null or to_day >= from_day)
);

-- Customer-specific free days or tariff, approved in Approvals > Money (entity_type dnd_override)
create table if not exists public.dnd_customer_overrides (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  party_id     uuid not null references public.parties(id),
  direction    text not null check (direction in ('Export','Import')),
  equipment_class text check (equipment_class in ('standard','special')),   -- null = both
  free_days    integer check (free_days >= 0),
  tariff_id    uuid references public.dnd_tariffs(id),
  valid_from   date not null,
  valid_to     date,
  approval_id  uuid references public.approvals(id),
  created_at   timestamptz not null default now()
);

-- Seed: the default printed on the CRO today. Slab days 1-7, 8-14, 15-21, 22-28, 29+ after the slab base.
do $$
declare t uuid; k text := '346b813c-572d-487a-ba55-e800f04753fd'; d text; cls text;
begin
  if not exists (select 1 from public.tenants where id = k::uuid) then return; end if;
  foreach d in array array['Export','Import'] loop
    foreach cls in array array['standard','special'] loop
      if exists (select 1 from public.dnd_tariffs where tenant_id = k::uuid and direction = d and equipment_class = cls) then continue; end if;
      insert into public.dnd_tariffs (tenant_id, name, direction, equipment_class, free_days, valid_from)
      values (k::uuid, 'CRO default ' || cls, d, cls, case cls when 'standard' then 7 else 5 end, date '2026-04-01') returning id into t;
      insert into public.dnd_tariff_slabs (tariff_id, from_day, to_day, rate_20, rate_40)
      select t, f, tday, r20, r40 from (values
        (1, 7,    case cls when 'standard' then 30 else 75 end,  case cls when 'standard' then 60 else 150 end),
        (8, 14,   case cls when 'standard' then 40 else 100 end, case cls when 'standard' then 80 else 200 end),
        (15, 21,  case cls when 'standard' then 60 else 125 end, case cls when 'standard' then 120 else 250 end),
        (22, 28,  case cls when 'standard' then 75 else 150 end, case cls when 'standard' then 150 else 300 end),
        (29, null,case cls when 'standard' then 90 else 200 end, case cls when 'standard' then 180 else 400 end)
      ) v(f, tday, r20, r40);
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. The clock. Staff may see days (no money). Returns one row per box on the booking.
-- ---------------------------------------------------------------------------
-- slab_base_days: days counted before slab day 1. Export = the box's free days. Import = the tariff's
-- standard free days (decision 2), so a customer's extra free days do not restart the slabs.
drop function if exists public.kl_box_clock(uuid);
create or replace function public.kl_box_clock(p_booking uuid)
returns table (container_id uuid, container_no text, size_group text, equipment_class text,
               clock_start date, clock_end date, days_used integer, free_days integer,
               free_left integer, chargeable_days integer, first_charge_date date, tariff_id uuid,
               slab_base_days integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_import_start text; v_import_slabs text;
begin
  select * into b from public.bookings where id = p_booking;
  if not found then return; end if;
  if not (b.tenant_id = public.auth_tenant_id() and (public.can_read_nvocc() or public.portal_can_see_booking(b.id))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_import_start := coalesce(public.kl_setting('import_dnd_start') #>> '{}', 'discharge');
  v_import_slabs := coalesce(public.kl_setting('import_slabs_from') #>> '{}', 'standard_free_days');

  return query
  with boxes as (
    select bc.container_id, c.container_no, bc.size_group, public.kl_equipment_class(c.container_type) cls
      from public.booking_containers bc join public.containers c on c.id = bc.container_id
     where bc.booking_id = b.id and bc.release_reason is distinct from 'swapped'),
  ev as (
    select x.container_id,
      (select min(e.event_at)::date from public.container_events e where e.container_id = x.container_id and e.booking_id = b.id
          and e.cancelled_at is null and e.event = case when b.direction = 'Export' then 'gate_out_depot' else 'discharge' end) ev_start,
      (select min(e.event_at)::date from public.container_events e where e.container_id = x.container_id and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_in_port' else 'gate_in_depot' end
          and e.event_at >= coalesce((select min(e2.event_at) from public.container_events e2 where e2.container_id = x.container_id
                                       and e2.booking_id = b.id and e2.cancelled_at is null), '-infinity')) ev_end
    from boxes x),
  t as (
    select x.*, ev.ev_end,
      case when b.direction = 'Import' and v_import_start = 'vessel_arrival' then coalesce(b.arrival_date, ev.ev_start) else ev.ev_start end st,
      (select dt.id from public.dnd_tariffs dt where dt.tenant_id = b.tenant_id and dt.direction = b.direction and dt.equipment_class = x.cls
          and dt.valid_from <= coalesce(ev.ev_start, current_date) and (dt.valid_to is null or dt.valid_to >= coalesce(ev.ev_start, current_date))
        order by dt.valid_from desc limit 1) tid
    from boxes x join ev on ev.container_id = x.container_id),
  f as (
    select t.*,
      coalesce((select o.free_days from public.dnd_customer_overrides o
                 where o.tenant_id = b.tenant_id and o.party_id::text = b.booking_party_id and o.direction = b.direction
                   and (o.equipment_class is null or o.equipment_class = t.cls) and o.approval_id is not null
                   and o.valid_from <= coalesce(t.st, current_date) and (o.valid_to is null or o.valid_to >= coalesce(t.st, current_date))
                 order by o.valid_from desc limit 1),
               (select dt.free_days from public.dnd_tariffs dt where dt.id = t.tid)) fd
    from t)
  select f.container_id, f.container_no, f.size_group, f.cls, f.st, f.ev_end,
         case when f.st is null then 0 else (coalesce(f.ev_end, current_date) - f.st + 1) end::int,
         f.fd::int,
         case when f.st is null then f.fd else greatest(f.fd - (coalesce(f.ev_end, current_date) - f.st + 1), 0) end::int,
         case when f.st is null then 0 else greatest((coalesce(f.ev_end, current_date) - f.st + 1) - f.fd, 0) end::int,
         case when f.st is null then null else f.st + f.fd end,
         f.tid,
         (case when b.direction = 'Import' and v_import_slabs = 'standard_free_days'
               then least(f.fd, (select dt.free_days from public.dnd_tariffs dt where dt.id = f.tid))
               else f.fd end)::int
    from f;
end $$;
grant execute on function public.kl_box_clock(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Amount for a day range of one box. Admin and Accounts only.
--    p_from / p_to are calendar dates; free days are skipped automatically.
-- ---------------------------------------------------------------------------
create or replace function public.kl_dnd_amount(p_booking uuid, p_container uuid, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path to 'public' as $$
declare k record; v_total numeric := 0; d date; n int; r numeric; v_is40 boolean;
begin
  if not public.kl_sees_amounts() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found or k.clock_start is null then return 0; end if;
  v_is40 := k.size_group like '40%' or k.size_group like '45%';
  d := greatest(p_from, k.clock_start);
  while d <= least(p_to, coalesce(k.clock_end, current_date)) loop
    n := (d - k.clock_start + 1) - k.slab_base_days;  -- slab day (import: counted on the standard free days)
    if (d - k.clock_start + 1) > k.free_days and n >= 1 then
      select case when v_is40 then s.rate_40 else s.rate_20 end into r
        from public.dnd_tariff_slabs s where s.tariff_id = k.tariff_id and s.from_day <= n and (s.to_day is null or s.to_day >= n)
       order by s.from_day desc limit 1;
      v_total := v_total + coalesce(r, 0);
    end if;
    d := d + 1;
  end loop;
  return v_total;
end $$;
grant execute on function public.kl_dnd_amount(uuid, uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. What has been billed. Interim bills allowed; ranges may never overlap.
-- ---------------------------------------------------------------------------
create table if not exists public.dnd_billing (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  booking_id    uuid not null references public.bookings(id),
  container_id  uuid not null references public.containers(id),
  billed_from   date not null,
  billed_to     date not null,
  chargeable_days integer not null,
  waived_days   integer not null default 0,
  amount        numeric not null,
  currency      text not null default 'USD',
  invoice_id    uuid references public.invoices(id),
  status        text not null default 'draft' check (status in ('draft','invoiced','cancelled')),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  check (billed_to >= billed_from)
);
do $$ begin
  alter table public.dnd_billing add constraint dnd_billing_no_double exclude using gist
    (container_id with =, booking_id with =, daterange(billed_from, billed_to, '[]') with &&) where (status <> 'cancelled');
exception when duplicate_object or duplicate_table then null; end $$;

create or replace function public.kl_raise_detention(p_booking uuid, p_container uuid, p_up_to date default current_date)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare k record; v_from date; v_to date; v_id uuid; v_amt numeric; v_days int;
begin
  if not public.kl_sees_amounts() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found or k.clock_start is null then raise exception 'Clock has not started for this box'; end if;
  select coalesce(max(billed_to) + 1, k.clock_start) into v_from from public.dnd_billing
   where booking_id = p_booking and container_id = p_container and status <> 'cancelled';
  v_to := least(p_up_to, coalesce(k.clock_end, current_date));
  if v_to < v_from then raise exception 'Nothing new to bill: billed through %', v_from - 1; end if;
  v_amt := public.kl_dnd_amount(p_booking, p_container, v_from, v_to);
  v_days := greatest(0, (v_to - k.clock_start + 1) - k.free_days) - greatest(0, (v_from - 1 - k.clock_start + 1) - k.free_days);
  insert into public.dnd_billing (booking_id, container_id, billed_from, billed_to, chargeable_days, amount, tenant_id)
  values (p_booking, p_container, v_from, v_to, v_days, v_amt, public.auth_tenant_id()) returning id into v_id;
  return v_id;
end $$;
grant execute on function public.kl_raise_detention(uuid, uuid, date) to authenticated;

-- RLS: rates and billed amounts are Admin + Accounts. Staff see days through kl_box_clock only.
alter table public.dnd_tariffs enable row level security;
alter table public.dnd_tariff_slabs enable row level security;
alter table public.dnd_customer_overrides enable row level security;
alter table public.dnd_billing enable row level security;
drop policy if exists "kl dnd tariffs read" on public.dnd_tariffs;
create policy "kl dnd tariffs read" on public.dnd_tariffs for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd tariffs write" on public.dnd_tariffs;
create policy "kl dnd tariffs write" on public.dnd_tariffs for all using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
drop policy if exists "kl dnd slabs read" on public.dnd_tariff_slabs;
create policy "kl dnd slabs read" on public.dnd_tariff_slabs for select using (exists (select 1 from public.dnd_tariffs t where t.id = tariff_id
  and t.tenant_id = (select public.auth_tenant_id())) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd slabs write" on public.dnd_tariff_slabs;
create policy "kl dnd slabs write" on public.dnd_tariff_slabs for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "kl dnd overrides read" on public.dnd_customer_overrides;
create policy "kl dnd overrides read" on public.dnd_customer_overrides for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd overrides write" on public.dnd_customer_overrides;
create policy "kl dnd overrides write" on public.dnd_customer_overrides for all using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
drop policy if exists "kl dnd billing read" on public.dnd_billing;
create policy "kl dnd billing read" on public.dnd_billing for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd billing update" on public.dnd_billing;
create policy "kl dnd billing update" on public.dnd_billing for update using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
-- Inserts only through kl_raise_detention().
