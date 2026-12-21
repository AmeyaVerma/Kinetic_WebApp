-- 2510 (Siddharth, 21 Dec: "slot cost per booking", one of the 5 NVOCC ideas he approved): each Kinetic NVOCC booking carries
-- what Kinetic pays the carrier for the slots its own boxes use, so the booking's margin is the real one.
-- NOT RUN. Written on the side branch claude/kinetic-slot-cost-21dec; run only on Siddharth's yes. Undo: 2510_undo.sql.
--
-- What it adds (Kinetic only, Admin only, the same money gate as buy and profit: kl_sees_profit()):
--   1. kl_slot_rates: the slot rate sheet. Slot partner (the line selling the slot), POL, POD, box type (20GP, 40HC, 40RF ...),
--      rate per box, currency, valid from / to. A blank POL, POD or box type means "any".
--   2. kl_booking_slot_costs: one row per booking and box type: boxes x rate per box, the partner, and where the rate came from.
--   3. kl_slot_rate_match(booking, box type): the best rate on the sheet for that booking (same lane first, then partial
--      matches; valid on the booking's ETD, else its booking date).
--   4. kl_set_booking_slot_costs(booking, rows): saves the rows AND writes one buy line per box type into booking_charges
--      ("Slot cost 20GP - <partner>"). So the Rates tab, the NVOCC list's profit and every report, which already read
--      sell - buy, show the real margin with no second sum anywhere. NVOCC stays buy and sell only (his 18 Dec rule).
--      Old slot buy lines of the booking are replaced, never stacked; other buy lines are never touched.
-- Nothing else changes. RKS and Fedrex are untouched (every call checks kl_tenant).

begin;

create table if not exists public.kl_slot_rates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  slot_partner  text not null check (length(trim(slot_partner)) > 0),
  pol           text,
  pod           text,
  box_type      text,
  rate          numeric not null check (rate >= 0),
  currency      text not null default 'USD' check (currency in ('USD', 'INR')),
  valid_from    date,
  valid_to      date,
  note          text,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  created_by    uuid default auth.uid(),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);
create index if not exists kl_slot_rates_lane on public.kl_slot_rates (tenant_id, upper(pol), upper(pod));

create table if not exists public.kl_booking_slot_costs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  booking_id    uuid not null references public.bookings(id) on delete cascade,
  box_type      text not null,
  boxes         integer not null check (boxes > 0),
  rate          numeric not null check (rate >= 0),
  currency      text not null default 'USD' check (currency in ('USD', 'INR')),
  slot_partner  text,
  rate_id       uuid references public.kl_slot_rates(id) on delete set null,  -- null: typed on the booking
  charge_id     uuid references public.booking_charges(id) on delete set null, -- the buy line this row wrote
  updated_at    timestamptz not null default now(),
  updated_by    uuid default auth.uid(),
  unique (booking_id, box_type)
);

alter table public.kl_slot_rates enable row level security;
alter table public.kl_booking_slot_costs enable row level security;
revoke all on public.kl_slot_rates, public.kl_booking_slot_costs from public, anon;
grant select, insert, update, delete on public.kl_slot_rates to authenticated;
grant select on public.kl_booking_slot_costs to authenticated;   -- written only through kl_set_booking_slot_costs

drop policy if exists "kl slot rates admin" on public.kl_slot_rates;
create policy "kl slot rates admin" on public.kl_slot_rates for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_on()) and (select public.kl_sees_profit()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.kl_on()) and (select public.kl_sees_profit()));
drop policy if exists "kl booking slot admin read" on public.kl_booking_slot_costs;
create policy "kl booking slot admin read" on public.kl_booking_slot_costs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_profit()));

-- Best sheet rate for one booking and box type. Ranked: exact POL and POD, then one of them, then any lane; a box-type match
-- beats a blank box type; newest valid_from wins a tie. Valid on the ETD, else the booking date, else today.
create or replace function public.kl_slot_rate_match(p_booking uuid, p_box_type text)
returns table (rate_id uuid, slot_partner text, rate numeric, currency text, pol text, pod text, box_type text, score int)
language sql stable security definer set search_path to 'public' as $$
  with b as (
    select bk.tenant_id, upper(trim(bk.pol)) pol, upper(trim(bk.pod)) pod,
           coalesce(bk.etd::date, bk.booking_date, current_date) on_day
    from public.bookings bk where bk.id = p_booking and bk.tenant_id = public.auth_tenant_id()
  )
  select r.id, r.slot_partner, r.rate, r.currency, r.pol, r.pod, r.box_type,
         (case when upper(trim(r.pol)) = b.pol then 4 else 0 end) + (case when upper(trim(r.pod)) = b.pod then 4 else 0 end)
         + (case when upper(trim(r.box_type)) = upper(trim(p_box_type)) then 2 else 0 end) as score
  from public.kl_slot_rates r, b
  where public.kl_sees_profit() and r.tenant_id = b.tenant_id and r.active
    and (r.pol is null or trim(r.pol) = '' or upper(trim(r.pol)) = b.pol)
    and (r.pod is null or trim(r.pod) = '' or upper(trim(r.pod)) = b.pod)
    and (r.box_type is null or trim(r.box_type) = '' or upper(trim(r.box_type)) = upper(trim(p_box_type)))
    and (r.valid_from is null or r.valid_from <= b.on_day) and (r.valid_to is null or r.valid_to >= b.on_day)
  order by score desc, r.valid_from desc nulls last, r.created_at desc
  limit 1
$$;

-- Save a booking's slot rows and its slot buy lines in one go.
-- p_rows: [{"box_type":"20GP","boxes":3,"rate":150,"currency":"USD","slot_partner":"X Line","rate_id":null}]. An empty array clears both.
create or replace function public.kl_set_booking_slot_costs(p_booking uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_tenant uuid; r jsonb; v_charge uuid; v_name text; n int := 0;
begin
  if not public.kl_sees_profit() then raise exception 'Only an Admin can set slot costs.'; end if;
  select tenant_id into v_tenant from public.bookings where id = p_booking;
  if v_tenant is null or v_tenant <> public.auth_tenant_id() then raise exception 'Booking not found.'; end if;
  if not public.kl_tenant(v_tenant) then raise exception 'Slot costs are for Kinetic NVOCC bookings only.'; end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then raise exception 'Slot rows must be a list.'; end if;

  -- drop the old slot buy lines first (only the ones this function wrote), then the rows
  delete from public.booking_charges c using public.kl_booking_slot_costs s
   where s.booking_id = p_booking and c.id = s.charge_id;
  delete from public.kl_booking_slot_costs where booking_id = p_booking;

  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    if coalesce((r->>'boxes')::int, 0) <= 0 then continue; end if;
    if (r->>'rate')::numeric is null or (r->>'rate')::numeric < 0 then raise exception 'Slot rate must be 0 or more.'; end if;
    v_name := 'Slot cost ' || upper(trim(r->>'box_type')) || coalesce(' - ' || nullif(trim(r->>'slot_partner'), ''), '');
    insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency)
    values (v_tenant, p_booking, v_name, 'buy', round((r->>'boxes')::int * (r->>'rate')::numeric, 2), upper(coalesce(nullif(r->>'currency', ''), 'USD')))
    returning id into v_charge;
    insert into public.kl_booking_slot_costs (tenant_id, booking_id, box_type, boxes, rate, currency, slot_partner, rate_id, charge_id)
    values (v_tenant, p_booking, upper(trim(r->>'box_type')), (r->>'boxes')::int, (r->>'rate')::numeric,
            upper(coalesce(nullif(r->>'currency', ''), 'USD')), nullif(trim(r->>'slot_partner'), ''),
            nullif(r->>'rate_id', '')::uuid, v_charge);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.kl_slot_rate_match(uuid, text), public.kl_set_booking_slot_costs(uuid, jsonb) from public, anon;
grant execute on function public.kl_slot_rate_match(uuid, text), public.kl_set_booking_slot_costs(uuid, jsonb) to authenticated;

commit;
