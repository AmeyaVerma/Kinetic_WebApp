-- 1164 (RKS final D, 15 Dec 2026): the agent rates formula, everywhere. Written by the Part D thread; NOT RUN.
-- Needs 0850 (ff_agent_rates.line_paid_rate), 0851/0852 (profit engine), 0853 (agent SOA), 0269/0271/0282 (agent statements),
-- 0941 (finance wrappers, if applied) and 0945. Patches each function in place (pg_get_functiondef + replace), so earlier patches are
-- kept; refuses to change anything it cannot find. Safe to run twice. Proof: 1164_proof.sql (BEGIN ... ROLLBACK).
--
-- Siddharth's rule (15 Dec):
--   Collect booking, per container type:
--     Sell / unit, Buy / unit (the rate agreed with the agent), Payable to line / unit (paid to the shipping line, ff_agent_rates.line_paid_rate),
--     Rebate from agent / unit = Payable to line − Buy, 0 when that is 0 or less (worked out, never typed; kept in rebate_rate).
--     Profit = Sell − Buy. Check: Sell − Payable to line + Rebate = Profit.
--   Prepaid booking (rule R8 of 0851: MBL freight terms, else freight terms, = 'Prepaid'): Sell and Buy only. No payable to line, no rebate.
--   No field is required: a blank Payable to line is kept blank (null) and means no rebate.
--
-- What was wrong: the booking card, the agent statements, the agent report and the profit engine's estimated GP all added the rebate on
-- top of Sell − Buy, so it was counted twice (Buy already is the line's money net of what the agent gives back).
--
-- Changes:
--   1. agent_rate_rebate(buy, paid, rebate) and agent_ship_rebate(ship, buy, paid, rebate): the one rebate rule (helpers).
--   2. tg_agent_rates_line_paid (0850): a blank Payable to line stays blank (was: filled with buy + rebate); a change of Buy keeps the
--      typed Payable to line and works the rebate out again.
--   3. save_agent_rates: also keeps "line_paid_rate" per row when the screen sends it (blank = null). Older callers are unchanged.
--   4. Profit engine: est_rebate = Payable to line − Buy, never below 0 (was: could go negative); est_gp = est_sell − est_buy
--      (was + est_rebate) in fin_booking_profit and fin_unbilled_jobs.
--   5. Agent statements (0269) and the agent report (0271): profit = sell − buy; the rebate shown is 0 on a prepaid booking; the
--      booking view also returns "paid" (Payable to line per unit). Approved statements keep their stored figures, so one whose
--      bookings had a rebate shows "Changed since SOA" until it is reopened and approved again: the old profit counted the rebate twice.
--   6. agent_soa_month / agent_soa_month_total (0853) rebuilt with Sell and Profit columns; collect rows: Payable to line and
--      Rebate from agent (= debit note line); prepaid rows: Sell and Buy only (payable to line null, rebate 0).

begin;

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ff_agent_rates' and column_name = 'line_paid_rate') then
    raise exception '1164: ff_agent_rates.line_paid_rate is missing. Run 0850 first.';
  end if;
end $$;

-- ── 1. The rebate rule ───────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Rebate from agent per unit: Payable to line − Buy, never below 0. An older row with no Payable to line but a typed rebate counts as buy + rebate.
create or replace function public.agent_rate_rebate(p_buy numeric, p_paid numeric, p_rebate numeric) returns numeric
language sql immutable set search_path to 'public' as $$
  select case
    when p_paid is not null then greatest(p_paid - coalesce(p_buy, 0), 0)
    else greatest(coalesce(p_rebate, 0), 0) end
$$;
grant execute on function public.agent_rate_rebate(numeric, numeric, numeric) to authenticated;

-- Prepaid as the profit engine reads it (0851 R8).
create or replace function public.booking_prepaid(p_ship uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select coalesce(nullif(trim(s.mbl_freight_terms), ''), s.freight_terms) = 'Prepaid' from public.ff_shipments s where s.id = p_ship), false)
$$;
revoke all on function public.booking_prepaid(uuid) from public, anon, authenticated;

-- The rebate of one booking's rate row: 0 on a prepaid booking.
create or replace function public.agent_ship_rebate(p_ship uuid, p_buy numeric, p_paid numeric, p_rebate numeric) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select case when public.booking_prepaid(p_ship) then 0::numeric else public.agent_rate_rebate(p_buy, p_paid, p_rebate) end
$$;
revoke all on function public.agent_ship_rebate(uuid, numeric, numeric, numeric) from public, anon, authenticated;

-- ── 2. Keep Payable to line and the rebate in step ───────────────────────────────────────────────────────────────────────────────
create or replace function public.tg_agent_rates_line_paid() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if new.line_paid_rate is not null then new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
    elsif new.rebate_rate > 0 then new.line_paid_rate := new.buy_rate + new.rebate_rate;   -- an older screen typed the rebate
    end if;                                                                                  -- else: blank, no rebate
  elsif new.line_paid_rate is distinct from old.line_paid_rate then
    new.rebate_rate := case when new.line_paid_rate is null then 0 else greatest(new.line_paid_rate - new.buy_rate, 0) end;
  elsif new.rebate_rate is distinct from old.rebate_rate then                                -- an older screen typed the rebate
    new.line_paid_rate := case when new.rebate_rate > 0 or old.line_paid_rate is not null then new.buy_rate + new.rebate_rate end;
  elsif new.buy_rate is distinct from old.buy_rate and new.line_paid_rate is not null then  -- Buy changed, Payable to line kept
    new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
  end if;
  return new;
end $$;
revoke all on function public.tg_agent_rates_line_paid() from public, anon, authenticated;
drop trigger if exists ff_agent_rates_line_paid on public.ff_agent_rates;
create trigger ff_agent_rates_line_paid before insert or update on public.ff_agent_rates
  for each row execute function public.tg_agent_rates_line_paid();

-- ── Patch helper (this session only) ─────────────────────────────────────────────────────────────────────────────────────────────
-- Finds the function by name (its Finance core first, when 0941 wrapped it), replaces every copy of p_old with p_new and re-creates it.
-- Already patched (p_mark there, or p_old gone and p_new there): nothing to do. Neither there: stop, nothing changes.
create or replace function pg_temp.p1164(p_names text[], p_old text, p_new text, p_mark text default null) returns void
language plpgsql as $$
declare v_name text; v_oid oid; v_n int; v_def text;
begin
  foreach v_name in array p_names loop
    select count(*), min(p.oid) into v_n, v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = v_name;
    if v_n > 1 then raise exception '1164: % has % versions; expected one', v_name, v_n; end if;
    exit when v_n = 1;
    v_oid := null;
  end loop;
  if v_oid is null then raise exception '1164: none of % was found', p_names; end if;
  v_def := pg_get_functiondef(v_oid);
  if p_mark is not null and position(p_mark in v_def) > 0 then raise notice '1164: % already patched', v_oid::regprocedure; return; end if;
  if position(p_old in v_def) = 0 then
    if position(p_new in v_def) > 0 then raise notice '1164: % already patched', v_oid::regprocedure; return; end if;
    raise exception '1164: [%] was not found in %; nothing changed', left(p_old, 90), v_oid::regprocedure;
  end if;
  execute replace(v_def, p_old, p_new);
  raise notice '1164: patched %', v_oid::regprocedure;
end $$;

-- ── 3. save_agent_rates keeps Payable to line as typed (blank included) when the screen sends it ──────────────────────────────────
do $$
declare v_def text := pg_get_functiondef('public.save_agent_rates(uuid, jsonb, text)'::regprocedure);
begin
  if position('1164: Payable to line' in v_def) = 0
     and (length(v_def) - length(replace(v_def, 'end loop;', ''))) / length('end loop;') <> 1 then
    raise exception '1164: save_agent_rates should have exactly one loop; nothing changed';
  end if;
end $$;
select pg_temp.p1164(array['save_agent_rates'], 'end loop;', $p$end loop;
  -- 1164: Payable to line per unit as typed (a blank clears it: no rebate). Rows without the key (older screens) keep theirs.
  update public.ff_agent_rates a
     set line_paid_rate = x.paid, updated_at = now()
    from (select nullif(trim(e->>'container_type'), '') as t, nullif(e->>'line_paid_rate', '')::numeric as paid
            from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e where e ? 'line_paid_rate') x
   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.line_paid_rate is distinct from x.paid;$p$,
  '1164: Payable to line per unit as typed');

-- ── 4. Profit engine ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.p1164(array['_fin_lines'],
  'q.n * (coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate) - r.buy_rate)',
  'q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate)');
revoke all on function public._fin_lines(uuid[]) from public, anon, authenticated;

select pg_temp.p1164(array['_fin_core_fin_booking_profit', 'fin_booking_profit'],
  'public.fin_m_add(public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0))), coalesce(a.er, public.fin_m(0, 0, 0, 0)))',
  'public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)))');

select pg_temp.p1164(array['_fin_core_fin_unbilled_jobs', 'fin_unbilled_jobs'], $o$ when 'est_rebate' then l.inr end$o$, $n$ end /*1164 no rebate*/$n$);
select pg_temp.p1164(array['_fin_core_fin_unbilled_jobs', 'fin_unbilled_jobs'], $o$ when 'est_rebate' then l.usd end$o$, $n$ end /*1164 no rebate usd*/$n$);
select pg_temp.p1164(array['_fin_core_fin_unbilled_jobs', 'fin_unbilled_jobs'], $o$ when 'est_rebate' then l.amount end end$o$, $n$ end /*1164 no rebate amount*/ end$n$);

-- ── 5. Agent statements and the agent report ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.p1164(array['_stmt_fig'],
  'q.n * r.rebate_rate when v_fx is not null then q.n * r.rebate_rate / v_fx',
  'q.n * public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate) when v_fx is not null then q.n * public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate) / v_fx');
select pg_temp.p1164(array['_stmt_rows'], 'f.sell_usd + f.rebate_usd - f.buy_usd', 'f.sell_usd - f.buy_usd');
select pg_temp.p1164(array['statement_get'], 'q.n * (x.sell_rate + x.rebate_rate - x.buy_rate)', 'q.n * (x.sell_rate - x.buy_rate)');
select pg_temp.p1164(array['statement_booking_view'], $o$'profit_usd', f.sell_usd + f.rebate_usd - f.buy_usd$o$, $n$'profit_usd', f.sell_usd - f.buy_usd$n$);
select pg_temp.p1164(array['statement_booking_view'], $o$'rebate', r.rebate_rate,$o$,
  $n$'rebate', public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate),
              'paid', case when public.booking_prepaid(p_ship) then null else coalesce(r.line_paid_rate, case when r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end) end,$n$);
select pg_temp.p1164(array['agent_report_money'], 'f.sell_usd + f.rebate_usd - f.buy_usd', 'f.sell_usd - f.buy_usd');

-- ── 6. The agent SOA month (0853), with Sell and Profit ──────────────────────────────────────────────────────────────────────────
drop function if exists public.agent_soa_month_total(uuid, date);
drop function if exists public.agent_soa_month(uuid, date);

create function public.agent_soa_month(p_agent uuid, p_month date)
returns table (line_no int, row_kind text, booking_id uuid, ref text, bl_no text, lane text, vessel text, made date, sizes text, containers int,
               currency text, sell numeric, buy numeric, paid_to_line numeric, rebate numeric, profit numeric, paid_to_agent numeric, debit_note numeric,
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
           round(sum(q.n * r.sell_rate), 2) as sell,
           round(sum(q.n * r.buy_rate), 2) as buy,
           -- Payable to line: null when no type has it filled (blank = no rebate)
           round(sum(q.n * coalesce(r.line_paid_rate, case when r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end)), 2) as paid,
           round(sum(q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate)), 2) as rebate
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
     where q.n > 0
     group by r.ff_shipment_id, coalesce(r.currency, 'USD')),
  head as (    -- one row per booking and currency (a booking with no rates still shows, in USD, with nothing to bill)
    select b.*, coalesce(rt.cur, 'USD') as cur, rt.sizes, coalesce(rt.n, b.containers) as n, coalesce(rt.sell, 0) as sell, coalesce(rt.buy, 0) as buy,
           rt.paid, coalesce(rt.rebate, 0) as rebate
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
    -- the booking rows: collect = Payable to line and Rebate from agent (the debit note line); prepaid = Sell and Buy only
    select h.made as k1, h.ref as k2, 0 as k3, 0 as k4, h.cur as k5,
           case when h.prepaid then 'Prepaid booking' else 'Booking' end as kind, h.booking_id, h.ref, h.lane, h.made, h.sizes, h.n, h.cur,
           h.sell, h.buy, case when h.prepaid then null::numeric else h.paid end as paid,
           case when h.prepaid then 0::numeric else h.rebate end as rebate, round(h.sell - h.buy, 2) as profit, null::numeric as to_agent,
           case when h.prepaid then 0::numeric else h.rebate end as dn, null::text as what, null::uuid as xid, null::uuid as billid
      from head h
    union all   -- paid to agent: bill lines, under their booking
    select b.made, b.ref, 1, ab.ln, ab.cur, 'Paid to agent', b.booking_id, b.ref, b.lane, b.made, null, null, ab.cur,
           null, null, null, null, null, round(ab.amount, 2), null, ab.what, null, ab.bid_bill
      from agent_bills ab join b on b.booking_id = ab.bid
    union all   -- hand-typed lines on a booking of the month go under it; the others after every booking
    select coalesce(b.made, 'infinity'::date), coalesce(b.ref, ''), case when e.kind = 'Paid to agent' then 2 else 3 end, 0, e.cur,
           e.kind, e.bid, coalesce(b.ref, s.ref), b.lane, b.made, null, null, e.cur,
           null, null, null, null, null, case when e.kind = 'Paid to agent' then round(e.amount, 2) end, case when e.kind = 'Extra charge' then round(e.amount, 2) end,
           e.narration, e.id, null
      from extras e
      left join b on b.booking_id = e.bid
      left join public.ff_shipments s on s.id = e.bid)
  select (row_number() over (order by r.k1, r.k2, r.k3, r.k4, r.k5, r.what))::int,
         r.kind, r.booking_id, r.ref, nullif(concat_ws(' / ', nullif(trim(s.hbl_no), ''), nullif(trim(s.mbl_no), '')), ''), r.lane,
         nullif(concat_ws(' / ', nullif(trim(s.vessel_name), ''), nullif(trim(s.voyage_no), '')), ''), r.made, r.sizes, r.n, r.cur,
         r.sell, r.buy, r.paid, r.rebate, r.profit, r.to_agent, r.dn, r.what, r.xid, r.billid
    from rows_ r
    left join public.ff_shipments s on s.id = r.booking_id
   order by 1;
end $$;

-- One row per currency. debit_note = rebate + extra_charges; net = debit_note − paid_to_agent; profit = sell − buy (booking rows).
create function public.agent_soa_month_total(p_agent uuid, p_month date)
returns table (currency text, bookings int, containers int, sell numeric, buy numeric, paid_to_line numeric, rebate numeric, profit numeric,
               extra_charges numeric, debit_note numeric, paid_to_agent numeric, net numeric)
language sql stable security definer set search_path to 'public' as $$
  select x.currency,
         count(distinct x.booking_id) filter (where x.row_kind in ('Booking', 'Prepaid booking'))::int,
         coalesce(sum(x.containers) filter (where x.row_kind in ('Booking', 'Prepaid booking')), 0)::int,
         coalesce(sum(x.sell), 0), coalesce(sum(x.buy), 0), coalesce(sum(x.paid_to_line), 0), coalesce(sum(x.rebate), 0), coalesce(sum(x.profit), 0),
         coalesce(sum(x.debit_note) filter (where x.row_kind = 'Extra charge'), 0),
         coalesce(sum(x.debit_note), 0), coalesce(sum(x.paid_to_agent), 0),
         coalesce(sum(x.debit_note), 0) - coalesce(sum(x.paid_to_agent), 0)
    from public.agent_soa_month(p_agent, p_month) x
   group by x.currency
   order by case when x.currency = 'USD' then 0 else 1 end, x.currency
$$;

do $$
declare f text;
begin
  foreach f in array array['public.agent_soa_month(uuid, date)', 'public.agent_soa_month_total(uuid, date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
