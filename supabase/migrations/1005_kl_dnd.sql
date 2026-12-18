-- 1005  Kinetic Line: free days and detention (D&D) on NVOCC boxes. Screens K13 Free days and D&D, K09 box, K07 invoicing.
-- Adapted from the handoff pack's 004_dnd.sql and checked against main (0001-0942, 1000-1004):
--   * bookings has no arrival_date: the import "vessel_arrival" option uses bookings.eta.
--   * Boxes come from booking_containers (1004); a box taken off or swapped before pick-up has no clock.
--   * Free days, first match wins: an approved customer override (dnd_customer_overrides), the live CRO's free days for
--     the box's size (export, 1004), the booking's own free days (free_days_origin / free_days_dest), the tariff.
--     Approved waivers (dnd_waivers) add days on top, and never restart the slabs.
--   * Days are calendar days in India time (Asia/Kolkata), start day counted.
--   * The ERP never bills by itself. Accounts or an Admin raises it (kl_raise_detention); the bill is then put on a KLINV
--     sales invoice in the booking's Invoicing tab. A line named "Detention <box> ..." links the bill to that invoice.
--   * Staff see days only. Rates and amounts need kl_sees_amounts() (Admin, or the kl.amounts.view tick). Profit never shows here.
--   * Waivers: staff ask with a reason (Approvals, type dnd_waiver, payload has days and reason, never an amount); an Admin decides.
-- Kinetic only: every function checks the booking is a Kinetic NVOCC booking; RKS and Fedrex are untouched.
-- DRAFT for Siddharth. Not run on Supabase. Needs btree_gist (1002) and 1000, 1001, 1004.

-- ---------------------------------------------------------------------------
-- 1. Tariff master (Admin writes; Admin and kl.amounts.view read; staff see free days through kl_dnd_free_days()).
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
  from_day  integer not null check (from_day >= 1),      -- slab day, 1-based, counted after the slab base
  to_day    integer,                                     -- null = thereafter
  rate_20   numeric not null check (rate_20 >= 0),
  rate_40   numeric not null check (rate_40 >= 0),
  check (to_day is null or to_day >= from_day)
);
create index if not exists dnd_tariff_slabs_tariff_idx on public.dnd_tariff_slabs (tariff_id, from_day);

-- Customer-specific free days or tariff (P8 agency agreements fill this; only rows with an approval count)
create table if not exists public.dnd_customer_overrides (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id(),
  party_id        uuid not null references public.parties(id),
  direction       text not null check (direction in ('Export','Import')),
  equipment_class text check (equipment_class in ('standard','special')),   -- null = both
  free_days       integer check (free_days >= 0),
  tariff_id       uuid references public.dnd_tariffs(id),
  valid_from      date not null,
  valid_to        date,
  approval_id     uuid references public.approvals(id),
  created_at      timestamptz not null default now()
);
create index if not exists dnd_customer_overrides_party_idx on public.dnd_customer_overrides (tenant_id, party_id, direction);

-- Seed: the default printed on the CRO today (Kinetic only). Slab days 1-7, 8-14, 15-21, 22-28, 29+ after the slab base.
do $$
declare t uuid; k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; d text; cls text;
begin
  if not exists (select 1 from public.tenants where id = k) then return; end if;
  foreach d in array array['Export','Import'] loop
    foreach cls in array array['standard','special'] loop
      if exists (select 1 from public.dnd_tariffs where tenant_id = k and direction = d and equipment_class = cls) then continue; end if;
      insert into public.dnd_tariffs (tenant_id, name, direction, equipment_class, free_days, valid_from, created_by)
      values (k, 'CRO default ' || cls, d, cls, case cls when 'standard' then 7 else 5 end, date '2026-04-01', null) returning id into t;
      insert into public.dnd_tariff_slabs (tariff_id, from_day, to_day, rate_20, rate_40)
      select t, f, tday, r20, r40 from (values
        (1, 7,     case cls when 'standard' then 30 else 75 end,  case cls when 'standard' then 60 else 150 end),
        (8, 14,    case cls when 'standard' then 40 else 100 end, case cls when 'standard' then 80 else 200 end),
        (15, 21,   case cls when 'standard' then 60 else 125 end, case cls when 'standard' then 120 else 250 end),
        (22, 28,   case cls when 'standard' then 75 else 150 end, case cls when 'standard' then 150 else 300 end),
        (29, null, case cls when 'standard' then 90 else 200 end, case cls when 'standard' then 180 else 400 end)
      ) v(f, tday, r20, r40);
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Waivers. Rows are written only when an Admin approves a dnd_waiver request (trigger below).
-- ---------------------------------------------------------------------------
create table if not exists public.dnd_waivers (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id(),
  booking_id    uuid not null references public.bookings(id) on delete cascade,
  container_id  uuid not null references public.containers(id),
  days          integer not null check (days > 0),
  reason        text not null,
  approval_id   uuid unique references public.approvals(id),
  created_at    timestamptz not null default now()
);
create index if not exists dnd_waivers_box_idx on public.dnd_waivers (booking_id, container_id);

do $c$ declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'approvals_entity_type_check' and conrelid = 'public.approvals'::regclass;
  if d is not null and position('dnd_waiver' in d) = 0 then
    alter table public.approvals drop constraint approvals_entity_type_check;
    execute 'alter table public.approvals add constraint approvals_entity_type_check '
      || replace(d, '''detention_waiver_early''::text', '''detention_waiver_early''::text, ''dnd_waiver''::text');
  end if;
end $c$;

-- ---------------------------------------------------------------------------
-- 3. The clock. One row per box on a Kinetic NVOCC booking. Days only, no money.
-- ---------------------------------------------------------------------------
create or replace function public.kl_local_date(p_at timestamptz) returns date
language sql immutable as $$ select (p_at at time zone 'Asia/Kolkata')::date $$;

drop function if exists public.kl_box_clock(uuid);
create or replace function public.kl_box_clock(p_booking uuid)
returns table (container_id uuid, container_no text, size_group text, equipment_class text,
               clock_start date, clock_end date, days_used integer, free_days integer, waived_days integer,
               free_left integer, chargeable_days integer, first_charge_date date, tariff_id uuid,
               slab_base_days integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v_import_start text; v_import_slabs text; v_today date := public.kl_local_date(now());
begin
  select x.id, x.tenant_id, x.direction, x.module, x.eta, x.free_days_origin, x.free_days_dest, x.booking_party_id
    into b from public.bookings x where x.id = p_booking;
  if not found then return; end if;
  if not (b.tenant_id = public.auth_tenant_id() and (public.can_read_nvocc() or public.portal_can_see_booking(b.id))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then return; end if;
  v_import_start := coalesce(public.kl_setting('import_dnd_start') #>> '{}', 'discharge');
  v_import_slabs := coalesce(public.kl_setting('import_slabs_from') #>> '{}', 'standard_free_days');

  return query
  with boxes as (
    select distinct on (bc.container_id) bc.container_id cid, c.container_no cno, bc.size_group sg,
           public.kl_equipment_class(c.container_type) cls, bc.cro_id
      from public.booking_containers bc join public.containers c on c.id = bc.container_id
     where bc.booking_id = b.id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')
     order by bc.container_id, bc.allocated_at desc),
  ev as (
    select x.*,
      (select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = x.cid and e.booking_id = b.id and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_out_depot' else 'discharge' end) ev_start
    from boxes x),
  ev2 as (
    select ev.*,
      (select public.kl_local_date(min(e.event_at)) from public.container_events e
        where e.container_id = ev.cid and e.cancelled_at is null
          and e.event = case when b.direction = 'Export' then 'gate_in_port' else 'gate_in_depot' end
          and public.kl_local_date(e.event_at) >= ev.ev_start) ev_end
    from ev),
  t as (
    select ev2.*,
      case when b.direction = 'Import' and v_import_start = 'vessel_arrival' and b.eta is not null
           then public.kl_local_date(b.eta) else ev2.ev_start end st,
      (select dt.id from public.dnd_tariffs dt where dt.tenant_id = b.tenant_id and dt.direction = b.direction and dt.equipment_class = ev2.cls
          and dt.valid_from <= coalesce(ev2.ev_start, v_today) and (dt.valid_to is null or dt.valid_to >= coalesce(ev2.ev_start, v_today))
        order by dt.valid_from desc limit 1) tid
    from ev2),
  f as (
    select t.*,
      (select dt.free_days from public.dnd_tariffs dt where dt.id = t.tid) tariff_fd,
      coalesce(
        (select o.free_days from public.dnd_customer_overrides o
          where o.tenant_id = b.tenant_id and o.party_id::text = b.booking_party_id and o.direction = b.direction
            and (o.equipment_class is null or o.equipment_class = t.cls) and o.approval_id is not null and o.free_days is not null
            and o.valid_from <= coalesce(t.st, v_today) and (o.valid_to is null or o.valid_to >= coalesce(t.st, v_today))
          order by o.valid_from desc limit 1),
        case when b.direction = 'Export' then
          (select cr.free_days from public.cro_documents cr where cr.id = t.cro_id and cr.voided_at is null and cr.free_days is not null) end,
        case when b.direction = 'Export' then
          (select cr.free_days from public.cro_documents cr where cr.booking_id = b.id and cr.size_group = t.sg
              and cr.voided_at is null and cr.free_days is not null order by cr.version desc nulls last limit 1) end,
        case when b.direction = 'Export' then b.free_days_origin else b.free_days_dest end,
        (select dt.free_days from public.dnd_tariffs dt where dt.id = t.tid),
        0) base_fd,
      coalesce((select sum(w.days) from public.dnd_waivers w where w.booking_id = b.id and w.container_id = t.cid), 0)::int wd
    from t),
  g as (
    select f.*, (f.base_fd + f.wd) fd,
           case when f.st is null then 0 else (coalesce(f.ev_end, v_today) - f.st + 1) end used
    from f)
  select g.cid, g.cno, g.sg, g.cls, g.st, g.ev_end,
         g.used::int, g.fd::int, g.wd,
         greatest(g.fd - g.used, 0)::int,
         greatest(g.used - g.fd, 0)::int,
         case when g.st is null then null else g.st + g.fd end,
         g.tid,
         (case when b.direction = 'Import' and v_import_slabs = 'standard_free_days' and g.tariff_fd is not null
               then least(g.base_fd, g.tariff_fd) else g.base_fd end)::int
    from g;
end $$;
revoke all on function public.kl_box_clock(uuid) from public, anon;
grant execute on function public.kl_box_clock(uuid) to authenticated;

-- Free days and slab day ranges without rates, for staff (K13 Tariffs tab, staff view)
create or replace function public.kl_dnd_free_days()
returns table (direction text, equipment_class text, free_days integer, slabs integer, valid_from date, valid_to date)
language sql stable security definer set search_path to 'public' as $$
  select t.direction, t.equipment_class, t.free_days, (select count(*)::int from public.dnd_tariff_slabs s where s.tariff_id = t.id), t.valid_from, t.valid_to
    from public.dnd_tariffs t
   where t.tenant_id = public.auth_tenant_id() and public.kl_on() and public.can_read_nvocc()
     and t.valid_from <= current_date and (t.valid_to is null or t.valid_to >= current_date)
   order by t.direction, t.equipment_class
$$;
revoke all on function public.kl_dnd_free_days() from public, anon;
grant execute on function public.kl_dnd_free_days() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Amount for a day range of one box. kl_sees_amounts() only. Free days are skipped.
-- ---------------------------------------------------------------------------
create or replace function public.kl_dnd_amount(p_booking uuid, p_container uuid, p_from date, p_to date)
returns numeric language plpgsql stable security definer set search_path to 'public' as $$
declare k record; v_total numeric := 0; d date; n int; r numeric; v_is40 boolean;
begin
  if not public.kl_sees_amounts() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found or k.clock_start is null or k.tariff_id is null then return 0; end if;
  v_is40 := k.size_group like '40%' or k.size_group like '45%';
  d := greatest(p_from, k.clock_start);
  while d <= least(p_to, coalesce(k.clock_end, public.kl_local_date(now()))) loop
    n := (d - k.clock_start + 1) - k.slab_base_days;   -- slab day (import: counted on the standard free days)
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
revoke all on function public.kl_dnd_amount(uuid, uuid, date, date) from public, anon;
grant execute on function public.kl_dnd_amount(uuid, uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. What has been billed. Interim bills allowed; billed ranges of a box can never overlap.
-- ---------------------------------------------------------------------------
create table if not exists public.dnd_billing (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null default public.auth_tenant_id(),
  booking_id      uuid not null references public.bookings(id),
  container_id    uuid not null references public.containers(id),
  billed_from     date not null,
  billed_to       date not null,
  chargeable_days integer not null,
  waived_days     integer not null default 0,
  amount          numeric not null,
  currency        text not null default 'USD',
  invoice_id      uuid references public.invoices(id) on delete set null,
  status          text not null default 'draft' check (status in ('draft','invoiced','cancelled')),
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  check (billed_to >= billed_from)
);
do $$ begin
  alter table public.dnd_billing add constraint dnd_billing_no_double exclude using gist
    (container_id with =, booking_id with =, daterange(billed_from, billed_to, '[]') with &&) where (status <> 'cancelled');
exception when duplicate_object or duplicate_table then null; end $$;
create index if not exists dnd_billing_invoice_idx on public.dnd_billing (invoice_id);

-- Raise detention for one box up to a date. Makes a draft bill that the KLINV picks up.
create or replace function public.kl_raise_detention(p_booking uuid, p_container uuid, p_up_to date default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare k record; v_from date; v_to date; v_id uuid; v_amt numeric; v_days int; v_cur text;
begin
  if not public.kl_sees_amounts() then raise exception 'Only an Admin, or someone ticked to see amounts, can raise detention.' using errcode = '42501'; end if;
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found then raise exception 'This box is not on a Kinetic NVOCC booking.'; end if;
  if k.clock_start is null then raise exception 'The clock has not started for %.', k.container_no; end if;
  select coalesce(max(billed_to) + 1, k.clock_start) into v_from from public.dnd_billing
   where booking_id = p_booking and container_id = p_container and status <> 'cancelled';
  v_to := least(coalesce(p_up_to, public.kl_local_date(now())), coalesce(k.clock_end, public.kl_local_date(now())));
  if v_to < v_from then raise exception 'Nothing new to bill for %: billed up to %.', k.container_no, to_char(v_from - 1, 'DD/MM/YYYY'); end if;
  v_days := greatest(0, (v_to - k.clock_start + 1) - k.free_days) - greatest(0, (v_from - k.clock_start) - k.free_days);
  if v_days <= 0 then raise exception '% is still in its free days up to %.', k.container_no, to_char(v_to, 'DD/MM/YYYY'); end if;
  v_amt := public.kl_dnd_amount(p_booking, p_container, v_from, v_to);
  select coalesce(t.currency, 'USD') into v_cur from public.dnd_tariffs t where t.id = k.tariff_id;
  insert into public.dnd_billing (booking_id, container_id, billed_from, billed_to, chargeable_days, waived_days, amount, currency, tenant_id)
  values (p_booking, p_container, v_from, v_to, v_days, k.waived_days, v_amt, coalesce(v_cur, 'USD'), public.auth_tenant_id())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_raise_detention(uuid, uuid, date) from public, anon;
grant execute on function public.kl_raise_detention(uuid, uuid, date) to authenticated;

-- Take back a draft bill that is not on an invoice yet
create or replace function public.kl_cancel_detention(p_billing uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.dnd_billing%rowtype;
begin
  if not public.kl_sees_amounts() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into r from public.dnd_billing where id = p_billing and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Bill not found.'; end if;
  if r.status <> 'draft' or r.invoice_id is not null then raise exception 'This bill is on an invoice. Cancel the invoice or raise a credit note.'; end if;
  update public.dnd_billing set status = 'cancelled' where id = p_billing;
end $$;
revoke all on function public.kl_cancel_detention(uuid) from public, anon;
grant execute on function public.kl_cancel_detention(uuid) to authenticated;

-- Link a bill to the invoice line "Detention <box> ..." when a Kinetic sales invoice on the booking is saved
create or replace function public.kl_link_detention_line() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare i record; v_box text;
begin
  if new.particulars is null or new.particulars not ilike 'Detention %' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type, x.status into i from public.invoices x where x.id = new.invoice_id;
  if not found or i.booking_id is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_box := upper(substring(new.particulars from '([A-Za-z]{4}\s?[0-9]{6}\s?[0-9])'));
  if v_box is null then return new; end if;
  v_box := regexp_replace(v_box, '\s', '', 'g');
  update public.dnd_billing d set invoice_id = i.id, status = 'invoiced'
   where d.booking_id = i.booking_id and d.status = 'draft' and d.invoice_id is null
     and d.container_id in (select c.id from public.containers c where upper(regexp_replace(c.container_no, '\s', '', 'g')) = v_box);
  return new;
end $$;
drop trigger if exists kl_link_detention_line on public.invoice_lines;
create trigger kl_link_detention_line after insert on public.invoice_lines for each row execute function public.kl_link_detention_line();

-- A cancelled invoice frees its bills again (draft, so they can go on a new invoice)
create or replace function public.kl_unlink_detention() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'Cancelled' and old.status is distinct from 'Cancelled' and public.kl_tenant(new.tenant_id) then
    update public.dnd_billing set invoice_id = null, status = 'draft' where invoice_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists kl_unlink_detention on public.invoices;
create trigger kl_unlink_detention after update of status on public.invoices for each row execute function public.kl_unlink_detention();

-- ---------------------------------------------------------------------------
-- 6. K13 board: every box with a clock on Kinetic NVOCC bookings. Amounts only for kl_sees_amounts(), else null.
-- ---------------------------------------------------------------------------
create or replace function public.kl_dnd_board(p_include_closed boolean default false)
returns table (booking_id uuid, booking_ref text, customer text, direction text, container_id uuid, container_no text,
               size_group text, equipment_class text, clock_start date, clock_end date, days_used integer, free_days integer,
               waived_days integer, free_left integer, chargeable_days integer, first_charge_date date,
               billed_to date, unbilled_days integer, waiver_pending boolean, accrued numeric, unbilled numeric, currency text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_amounts boolean := public.kl_sees_amounts(); r record; k record; v_billed date; v_from date;
begin
  if not (public.kl_on() and public.can_read_nvocc() and (public.is_admin() or public.can('kl.dnd.view') or v_amounts)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select b.id, b.booking_ref, b.booking_party_name, b.direction from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc'
       and coalesce(b.cancelled, false) = false and coalesce(b.voided, false) = false
       and exists (select 1 from public.booking_containers bc where bc.booking_id = b.id)
  loop
    for k in select * from public.kl_box_clock(r.id) loop
      if k.clock_start is null then continue; end if;
      if k.clock_end is not null and not p_include_closed
         and not exists (select 1 from public.dnd_billing d where d.booking_id = r.id and d.container_id = k.container_id and d.status = 'draft')
         and k.chargeable_days <= coalesce((select sum(d.chargeable_days) from public.dnd_billing d
                                             where d.booking_id = r.id and d.container_id = k.container_id and d.status <> 'cancelled'), 0)
      then continue; end if;   -- stopped and fully billed (or never chargeable): off the running board
      select max(d.billed_to) into v_billed from public.dnd_billing d
       where d.booking_id = r.id and d.container_id = k.container_id and d.status <> 'cancelled';
      v_from := coalesce(v_billed + 1, k.clock_start);
      booking_id := r.id; booking_ref := r.booking_ref; customer := r.booking_party_name; direction := r.direction;
      container_id := k.container_id; container_no := k.container_no; size_group := k.size_group; equipment_class := k.equipment_class;
      clock_start := k.clock_start; clock_end := k.clock_end; days_used := k.days_used; free_days := k.free_days;
      waived_days := k.waived_days; free_left := k.free_left; chargeable_days := k.chargeable_days; first_charge_date := k.first_charge_date;
      billed_to := v_billed;
      unbilled_days := greatest(0, k.days_used - k.free_days) - greatest(0, (v_from - k.clock_start) - k.free_days);
      waiver_pending := exists (select 1 from public.approvals a where a.entity_type = 'dnd_waiver' and a.status = 'Pending'
                                  and a.booking_id = r.id and a.payload ->> 'container_id' = k.container_id::text);
      if v_amounts then
        accrued := public.kl_dnd_amount(r.id, k.container_id, k.clock_start, coalesce(k.clock_end, public.kl_local_date(now())));
        unbilled := case when unbilled_days > 0 then public.kl_dnd_amount(r.id, k.container_id, v_from, coalesce(k.clock_end, public.kl_local_date(now()))) else 0 end;
        currency := coalesce((select t.currency from public.dnd_tariffs t where t.id = k.tariff_id), 'USD');
      else
        accrued := null; unbilled := null; currency := null;
      end if;
      return next;
    end loop;
  end loop;
end $$;
revoke all on function public.kl_dnd_board(boolean) from public, anon;
grant execute on function public.kl_dnd_board(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Waiver request and its effect on approval. The approval carries days and the reason only, never an amount.
-- ---------------------------------------------------------------------------
create or replace function public.kl_request_dnd_waiver(p_booking uuid, p_container uuid, p_days integer, p_reason text)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b record; k record; v_id uuid; v_me text;
begin
  if not (public.is_admin() or public.can('kl.dnd.view')) then
    raise exception 'You do not have access to Free days and D&D. Ask an Admin to tick it.' using errcode = '42501';
  end if;
  if coalesce(p_days, 0) <= 0 then raise exception 'Give the number of days to waive.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A waiver needs a reason.'; end if;
  select x.id, x.booking_ref, x.tenant_id into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) then raise exception 'Booking not found.'; end if;
  select * into k from public.kl_box_clock(p_booking) x where x.container_id = p_container;
  if not found then raise exception 'This box is not on the booking.'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'dnd_waiver' and a.status = 'Pending'
               and a.booking_id = p_booking and a.payload ->> 'container_id' = p_container::text) then
    raise exception 'A waiver for % is already waiting for an Admin.', k.container_no;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'dnd_waiver', p_container::text, p_booking, b.booking_ref || ' · ' || k.container_no,
          'Waive ' || p_days || ' detention day' || case when p_days = 1 then '' else 's' end || ' on ' || k.container_no || ' (' || b.booking_ref || '): ' || trim(p_reason),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('container_id', p_container, 'container_no', k.container_no, 'days', p_days, 'reason', trim(p_reason)))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_request_dnd_waiver(uuid, uuid, integer, text) from public, anon;
grant execute on function public.kl_request_dnd_waiver(uuid, uuid, integer, text) to authenticated;

create or replace function public.kl_apply_dnd_waiver() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.entity_type = 'dnd_waiver' and new.status = 'Approved' and old.status is distinct from 'Approved' then
    insert into public.dnd_waivers (tenant_id, booking_id, container_id, days, reason, approval_id)
    values (new.tenant_id, new.booking_id, (new.payload ->> 'container_id')::uuid, (new.payload ->> 'days')::int,
            coalesce(new.payload ->> 'reason', ''), new.id)
    on conflict (approval_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists kl_apply_dnd_waiver on public.approvals;
create trigger kl_apply_dnd_waiver after update of status on public.approvals for each row execute function public.kl_apply_dnd_waiver();

-- Approval matrix: the Kinetic rows show only on Kinetic (RKS and Fedrex lists are unchanged)
create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_note','Credit and debit notes',false),
    ('booking_change','Change of a key booking field',false),
    ('booking_resume','Resume a held booking',false), ('booking_hold','Hold a booking',false),
    ('booking_reuse','Reuse a held booking',false),
    ('booking_close','Close a booking',false),
    ('booking_reopen','Edit a closed booking',false),
    ('vendor_bill_variance','Vendor bills (purchase invoices)',false),
    ('invoice_release','Release before payment',false),
    ('master_change','New master record',false),
    ('master_addition','Master entry added from a booking (already in use)',false),
    ('invoice_identity','Invoice identity (address, LUT, bank, terms)',false),
    ('portal_account','Portal logins',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('credit_note','Invoice change',false),
    ('mark_as_paid','Payments',false),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('agent_charges','Change to agreed charges',true),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
  union all
  select * from (values ('dnd_waiver','Detention waiver (days)',false)) v(entity_type, label, second_admin)
   where public.auth_tenant_id() is not null and public.kl_on()
$$;

-- ---------------------------------------------------------------------------
-- 8. RLS: rates and billed amounts are Admin and kl.amounts.view. Staff see days through the functions above.
-- ---------------------------------------------------------------------------
alter table public.dnd_tariffs enable row level security;
alter table public.dnd_tariff_slabs enable row level security;
alter table public.dnd_customer_overrides enable row level security;
alter table public.dnd_billing enable row level security;
alter table public.dnd_waivers enable row level security;
drop policy if exists "kl dnd tariffs read" on public.dnd_tariffs;
create policy "kl dnd tariffs read" on public.dnd_tariffs for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd tariffs write" on public.dnd_tariffs;
create policy "kl dnd tariffs write" on public.dnd_tariffs for all using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
drop policy if exists "kl dnd slabs read" on public.dnd_tariff_slabs;
create policy "kl dnd slabs read" on public.dnd_tariff_slabs for select using (exists (select 1 from public.dnd_tariffs t where t.id = tariff_id
  and t.tenant_id = (select public.auth_tenant_id())) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd slabs write" on public.dnd_tariff_slabs;
create policy "kl dnd slabs write" on public.dnd_tariff_slabs for all
  using (exists (select 1 from public.dnd_tariffs t where t.id = tariff_id and t.tenant_id = (select public.auth_tenant_id())) and (select public.is_admin()))
  with check (exists (select 1 from public.dnd_tariffs t where t.id = tariff_id and t.tenant_id = (select public.auth_tenant_id())) and (select public.is_admin()));
drop policy if exists "kl dnd overrides read" on public.dnd_customer_overrides;
create policy "kl dnd overrides read" on public.dnd_customer_overrides for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl dnd overrides write" on public.dnd_customer_overrides;
create policy "kl dnd overrides write" on public.dnd_customer_overrides for all using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
drop policy if exists "kl dnd billing read" on public.dnd_billing;
create policy "kl dnd billing read" on public.dnd_billing for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
-- No insert, update or delete policy on dnd_billing: bills change only through the functions above.
drop policy if exists "kl dnd waivers read" on public.dnd_waivers;
create policy "kl dnd waivers read" on public.dnd_waivers for select using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
-- No write policy on dnd_waivers: rows come only from an approved dnd_waiver request.

revoke all on function public.kl_link_detention_line() from public, anon, authenticated;
revoke all on function public.kl_unlink_detention() from public, anon, authenticated;
revoke all on function public.kl_apply_dnd_waiver() from public, anon, authenticated;

grant select on public.dnd_tariffs, public.dnd_tariff_slabs, public.dnd_customer_overrides, public.dnd_billing, public.dnd_waivers to authenticated;
grant insert, update, delete on public.dnd_tariffs, public.dnd_tariff_slabs, public.dnd_customer_overrides to authenticated;
revoke insert, update, delete on public.dnd_billing, public.dnd_waivers from anon, authenticated;
