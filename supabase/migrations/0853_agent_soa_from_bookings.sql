-- 0853 (M9 Block C, item #25 with 108, 109, 111, 112, 118): the agent statement of account, built from the bookings.
-- Needs 0850 (ff_agent_rates.line_paid_rate) and 0851 (_fin_bookings). Written by the Finance thread; NOT RUN.
-- Proof: 0853_proof.sql (BEGIN ... ROLLBACK, read-only, three real RKS agent months picked at run time).
--
-- ── What one agent's month holds ──────────────────────────────────────────────────────────────────────────────────────────────
--  Month: a booking belongs to the month it was MADE (booking date in India time), Siddharth's SOA rule of 7 Dec. The profit
--         engine's profit month (first Tax Invoice, else ETA) is for the P&L; the SOA keeps the booking date.
--  Booking rows (collect): one row per booking of the agent and rate currency. Buy, Paid to line and Rebate from the booking's
--         agent rates x containers of each type. Rebate = (Paid to line - Buy) x containers: the engine's rule R8 (0851).
--  Prepaid booking rows: freight is paid to the agent, so no rebate. Buy and Paid to line are shown, Rebate is 0.
--  Paid to agent lines: every line of a vendor bill from this agent on the booking (vendor_bills.vendor_agent_id), each with its
--         narration, plus lines typed by hand on the month (soa_agent_extras, kind "Paid to agent"). Several per booking.
--  Extra charge rows: charges to the agent typed by hand on the month (soa_agent_extras, kind "Extra charge"), with a narration
--         and, if wanted, the booking they belong to.
--  Debit note = the month total: Rebates + Extra charges, per currency. Paid to agent is shown beside it, with the net
--         (debit note - paid to agent); it is never put on the debit note itself, because a debit note has no minus lines.
--  Admin only: both functions are SECURITY DEFINER and refuse anyone who is not an Admin of the agent's company; the extras
--         table is Admin-only by RLS. Revoked from public and anon.
--
-- ── Public functions (inputs → outputs) ───────────────────────────────────────────────────────────────────────────────────────
--  agent_soa_month(p_agent uuid, p_month date)
--      → the statement rows in order: line_no, row_kind ('Booking' | 'Prepaid booking' | 'Paid to agent' | 'Extra charge'),
--        booking_id, ref, bl_no, lane, vessel, made, sizes, containers, currency, buy, paid_to_line, rebate, paid_to_agent,
--        debit_note, narration, extra_id (a hand-typed line), bill_id (a vendor bill line).
--        Booking rows carry buy, paid_to_line, rebate and debit_note (= rebate); a prepaid booking row has rebate 0. Paid to
--        agent rows carry paid_to_agent only; Extra charge rows carry debit_note only. Every amount column adds up cleanly.
--  agent_soa_month_total(p_agent uuid, p_month date)
--      → one row per currency: currency, bookings, containers, buy, paid_to_line, rebate, extra_charges, debit_note,
--        paid_to_agent, net. debit_note = rebate + extra_charges; net = debit_note - paid_to_agent.
--  soa_link_debit_note(p_month uuid, p_invoice uuid): keeps the debit note raised for an agent month on soa_months.debit_note_id.

-- ── Hand-typed lines of an agent month ────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.soa_agent_extras (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  agent_id uuid not null references public.agents(id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  kind text not null check (kind in ('Extra charge', 'Paid to agent')),
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  narration text not null check (length(trim(narration)) > 0),
  currency text not null default 'USD' check (currency in ('USD', 'INR')),
  amount numeric not null check (amount > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists soa_agent_extras_month on public.soa_agent_extras (agent_id, month);

alter table public.soa_agent_extras enable row level security;
drop policy if exists "soa agent extras admin" on public.soa_agent_extras;
create policy "soa agent extras admin" on public.soa_agent_extras for all to authenticated
  using (public.is_company_admin(tenant_id)) with check (public.is_company_admin(tenant_id));
revoke all on public.soa_agent_extras from public, anon;
grant select, insert, update, delete on public.soa_agent_extras to authenticated;

-- Same company as the agent, and no change once the month is approved (Finalised) or settled (Completed).
create or replace function public.tg_soa_agent_extras_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r public.soa_agent_extras; v_t uuid;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  if tg_op <> 'DELETE' then
    select a.tenant_id into v_t from public.agents a where a.id = new.agent_id;
    if v_t is distinct from new.tenant_id then raise exception 'That agent is not in this company.' using errcode = 'check_violation'; end if;
    if new.ff_shipment_id is not null and not exists (select 1 from public.ff_shipments s where s.id = new.ff_shipment_id and s.tenant_id = new.tenant_id) then
      raise exception 'That booking is not in this company.' using errcode = 'check_violation';
    end if;
  end if;
  if exists (select 1 from public.soa_months m where m.agent_id = r.agent_id and m.month = r.month and m.status in ('Finalised', 'Completed'))
     or (tg_op = 'UPDATE' and exists (select 1 from public.soa_months m where m.agent_id = old.agent_id and m.month = old.month and m.status in ('Finalised', 'Completed'))) then
    raise exception 'This month''s statement is approved. Reopen it to change its lines.' using errcode = 'restrict_violation';
  end if;
  return r;
end $$;
drop trigger if exists soa_agent_extras_guard on public.soa_agent_extras;
create trigger soa_agent_extras_guard before insert or update or delete on public.soa_agent_extras
  for each row execute function public.tg_soa_agent_extras_guard();
revoke all on function public.tg_soa_agent_extras_guard() from public, anon, authenticated;

-- The debit note raised for the month (one per agent month).
alter table public.soa_months add column if not exists debit_note_id uuid references public.invoices(id) on delete set null;

-- ── Who may read an agent's money ─────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public._soa_agent_tenant(p_agent uuid) returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid;
begin
  select a.tenant_id into v_t from public.agents a where a.id = p_agent;
  if auth.uid() is null or v_t is null or not public.is_company_admin(v_t) then
    raise exception 'The agent statement''s money is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  return v_t;
end $$;
revoke all on function public._soa_agent_tenant(uuid) from public, anon, authenticated;

-- ── The statement rows ────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.agent_soa_month(p_agent uuid, p_month date)
returns table (line_no int, row_kind text, booking_id uuid, ref text, bl_no text, lane text, vessel text, made date, sizes text, containers int,
               currency text, buy numeric, paid_to_line numeric, rebate numeric, paid_to_agent numeric, debit_note numeric,
               narration text, extra_id uuid, bill_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public._soa_agent_tenant(p_agent); v_m date := date_trunc('month', p_month)::date;
begin
  return query
  with b as (
    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from public._fin_bookings(array[v_t]) x
      join public.ff_shipments s on s.id = x.booking_id
     where s.agent_ref = p_agent and x.made >= v_m and x.made < (v_m + interval '1 month')::date),
  rates as (   -- per booking and rate currency; containers of each type as the engine counts them (0851)
    select r.ff_shipment_id as bid, coalesce(r.currency, 'USD') as cur,
           string_agg(q.n || '×' || r.container_type, ', ' order by r.container_type) as sizes, sum(q.n)::int as n,
           round(sum(q.n * r.buy_rate), 2) as buy,
           round(sum(q.n * coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate)), 2) as paid
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
     where q.n > 0
     group by r.ff_shipment_id, coalesce(r.currency, 'USD')),
  head as (    -- one row per booking and currency (a booking with no rates still shows, in USD, with nothing to bill)
    select b.*, coalesce(rt.cur, 'USD') as cur, rt.sizes, coalesce(rt.n, b.containers) as n, coalesce(rt.buy, 0) as buy, coalesce(rt.paid, 0) as paid
      from b left join rates rt on rt.bid = b.booking_id),
  agent_bills as (   -- what was paid to the agent on its bookings: each bill line with its narration
    select v.ff_shipment_id as bid, v.id as bid_bill, coalesce(l.currency, v.currency, 'INR') as cur,
           coalesce(l.amount, v.amount) as amount, coalesce(l.line_no, 0) as ln,
           coalesce(nullif(trim(l.narration), ''), nullif(trim(l.item_name), ''), 'Bill ' || coalesce(nullif(v.vendor_invoice_no, ''), v.bill_no)) as what
      from public.vendor_bills v
      left join public.vendor_bill_lines l on l.bill_id = v.id
     where v.tenant_id = v_t and v.vendor_agent_id = p_agent and coalesce(v.status, '') <> 'Rejected'
       and v.ff_shipment_id in (select b.booking_id from b)),
  extras as (
    select e.id, e.kind, e.ff_shipment_id as bid, e.currency as cur, e.amount, e.narration, e.created_at
      from public.soa_agent_extras e
     where e.tenant_id = v_t and e.agent_id = p_agent and e.month = v_m),
  rows_ as (
    -- the booking rows
    select h.made as k1, h.ref as k2, 0 as k3, 0 as k4, h.cur as k5,
           case when h.prepaid then 'Prepaid booking' else 'Booking' end as kind, h.booking_id, h.ref, h.lane, h.made, h.sizes, h.n, h.cur,
           h.buy, h.paid, case when h.prepaid then 0::numeric else round(h.paid - h.buy, 2) end as rebate, null::numeric as to_agent,
           case when h.prepaid then 0::numeric else round(h.paid - h.buy, 2) end as dn, null::text as what, null::uuid as xid, null::uuid as billid
      from head h
    union all   -- paid to agent: bill lines, under their booking
    select b.made, b.ref, 1, ab.ln, ab.cur, 'Paid to agent', b.booking_id, b.ref, b.lane, b.made, null, null, ab.cur,
           null, null, null, round(ab.amount, 2), null, ab.what, null, ab.bid_bill
      from agent_bills ab join b on b.booking_id = ab.bid
    union all   -- hand-typed lines on a booking of the month go under it; the others after every booking
    select coalesce(b.made, 'infinity'::date), coalesce(b.ref, ''), case when e.kind = 'Paid to agent' then 2 else 3 end, 0, e.cur,
           e.kind, e.bid, coalesce(b.ref, s.ref), b.lane, b.made, null, null, e.cur,
           null, null, null, case when e.kind = 'Paid to agent' then round(e.amount, 2) end, case when e.kind = 'Extra charge' then round(e.amount, 2) end,
           e.narration, e.id, null
      from extras e
      left join b on b.booking_id = e.bid
      left join public.ff_shipments s on s.id = e.bid)
  select (row_number() over (order by r.k1, r.k2, r.k3, r.k4, r.k5, r.what))::int,
         r.kind, r.booking_id, r.ref, nullif(concat_ws(' / ', nullif(trim(s.hbl_no), ''), nullif(trim(s.mbl_no), '')), ''), r.lane,
         nullif(concat_ws(' / ', nullif(trim(s.vessel_name), ''), nullif(trim(s.voyage_no), '')), ''), r.made, r.sizes, r.n, r.cur,
         r.buy, r.paid, r.rebate, r.to_agent, r.dn, r.what, r.xid, r.billid
    from rows_ r
    left join public.ff_shipments s on s.id = r.booking_id
   order by 1;
end $$;

-- ── The month total, per currency: the debit note ──────────────────────────────────────────────────────────────────────────────
create or replace function public.agent_soa_month_total(p_agent uuid, p_month date)
returns table (currency text, bookings int, containers int, buy numeric, paid_to_line numeric, rebate numeric, extra_charges numeric,
               debit_note numeric, paid_to_agent numeric, net numeric)
language sql stable security definer set search_path to 'public' as $$
  select x.currency,
         count(distinct x.booking_id) filter (where x.row_kind in ('Booking', 'Prepaid booking'))::int,
         coalesce(sum(x.containers) filter (where x.row_kind in ('Booking', 'Prepaid booking')), 0)::int,
         coalesce(sum(x.buy), 0), coalesce(sum(x.paid_to_line), 0), coalesce(sum(x.rebate), 0),
         coalesce(sum(x.debit_note) filter (where x.row_kind = 'Extra charge'), 0),
         coalesce(sum(x.debit_note), 0), coalesce(sum(x.paid_to_agent), 0),
         coalesce(sum(x.debit_note), 0) - coalesce(sum(x.paid_to_agent), 0)
    from public.agent_soa_month(p_agent, p_month) x
   group by x.currency
   order by case when x.currency = 'USD' then 0 else 1 end, x.currency
$$;

-- ── Keep the month's debit note on the month ──────────────────────────────────────────────────────────────────────────────────
create or replace function public.soa_link_debit_note(p_month uuid, p_invoice uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare m public.soa_months; v_party uuid;
begin
  select * into m from public.soa_months where id = p_month;
  if not found then raise exception 'That statement does not exist.' using errcode = 'no_data_found'; end if;
  perform public._soa_agent_tenant(m.agent_id);
  if p_invoice is not null then
    select a.party_id into v_party from public.agents a where a.id = m.agent_id;
    if not exists (select 1 from public.invoices i where i.id = p_invoice and i.tenant_id = m.tenant_id and i.doc_kind = 'Debit Note'
                     and i.deleted_at is null and (v_party is null or i.party_id = v_party)) then
      raise exception 'Choose a debit note raised to this agent.' using errcode = 'check_violation';
    end if;
  end if;
  update public.soa_months set debit_note_id = p_invoice where id = p_month;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.agent_soa_month(uuid, date)', 'public.agent_soa_month_total(uuid, date)', 'public.soa_link_debit_note(uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
