-- 0852 (M9 profit engine, part 3 of 3): what each Finance screen reads. Every figure comes from 0851's one calculation
-- (fin_booking_profit and the lines behind it); nothing here works profit out a second way. Needs 0850 and 0851.
-- Written by the Finance thread; NOT RUN. Proof: 0852_proof.sql (BEGIN ... ROLLBACK, read-only).
-- Admin only, enforced here (R11): every public function is SECURITY DEFINER, refuses non-Admins through fin_tenants /
-- fin_booking_profit, and is revoked from public and anon. Money comes back as 0851's money object {inr, usd, usd_part, no_rate}.
--
-- ── Public functions (inputs → outputs). p_company 'rks' | 'kinetic' | 'fedrex' | 'all'; p_from / p_to as in fin_booking_profit ──
--  fin_profit_by_month(p_company, p_from, p_to)
--      → month, bookings, teu, revenue, cost, gp, est_gp, proforma, rebate, booking_ids                  (Owner dashboard, P&L chart)
--  fin_sales(p_company, p_from, p_to, p_by 'customer' | 'service' | 'lane' | 'agent')
--      → key, bookings, teu, revenue, gp, proforma, booking_ids. By customer = by INVOICE party (R9): revenue to each party, the
--        booking's cost and TEU shared by revenue share. A booking with no issued document stays with its booking customer.
--  fin_customer_profit(p_company, p_from, p_to)
--      → customer, customer_id, bookings, teu, revenue, gp, margin_pct, overdue, booking_ids  (overdue: open issued documents of that
--        party due before p_to, or before today when p_to is later)
--  fin_agent_profit(p_company, p_from, p_to)     → agent_id, agent, bookings, teu, gp, est_gp, rebate, booking_ids
--  fin_rebates(p_company, p_from, p_to)
--      → one row per booking and container type: booking_id, ref, profit_month, agent_id, agent, line_name, container_type,
--        containers, currency, prepaid, paid_to_line, buy, rebate (rebate = (paid - buy) x containers, 0 when prepaid)
--  fin_gp_per_teu(p_company, p_from, p_to, p_by 'month' | 'customer' | 'lane' | 'service' | 'agent')
--      → key, teu, gp, gp_per_teu (null when no TEU), booking_ids
--  fin_leakage(p_company, p_from, p_to)
--      → booking_id, ref, customer, kind, detail, amount. Kinds: 'No profit month', 'Billed on proforma only',
--        'Cost but no invoice', 'Bill not matched in Zoho', 'Loss-making', 'No exchange rate'
--  fin_cash_forecast(p_company, p_today, p_weeks default 8)
--      → week_start (Monday; null = documents with no due date), inflow (open receivables), outflow (open payables), net,
--        booking_ids. Anything already overdue falls in the current week.
--  fin_margin_alerts(p_company, p_from, p_to, p_min_pct default 10)
--      → booking_id, ref, customer, est_margin_pct, actual_margin_pct, gp, est_gp, reason
--  fin_agent_scorecard(p_company, p_from, p_to)
--      → agent_id, agent, bookings, teu, gp, rebate, soa_open (agent SOA months not yet Completed), days_to_settle (average days
--        from sending an SOA to completing it, last 12 months), booking_ids
--  fin_unbilled_jobs(p_company, p_from, p_to, p_today)
--      → booking_id, ref, company, customer, direction, mode, lane, agent, status, sailed, made, days_since_sailing, has_proforma,
--        est_gp (the estimate waiting to be billed). Made in the period, sailed by p_today (or no sailing date), no issued Tax Invoice.
--  The booking card reads fin_booking_profit(null, null, null, <booking id>) from 0851.

-- a money object times a number (a share of a booking)
create or replace function public.fin_m_scale(a jsonb, k numeric) returns jsonb
language sql immutable set search_path to 'public' as $$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) * k, coalesce((a->>'usd')::numeric, 0) * k, coalesce((a->>'usd_part')::numeric, 0) * k, coalesce((a->>'no_rate')::bigint, 0))
$$;
grant execute on function public.fin_m_scale(jsonb, numeric) to authenticated;

-- money object → rupees, for sorting and percentages
create or replace function public.fin_inr(a jsonb) returns numeric
language sql immutable set search_path to 'public' as $$ select coalesce((a->>'inr')::numeric, 0) $$;
grant execute on function public.fin_inr(jsonb) to authenticated;

-- ── Internal: each booking's share per invoice party (R9). Revoked from everyone. ──────────────────────────────────────────────
create or replace function public._fin_party_split(p_company text, p_from date, p_to date)
returns table (booking_id uuid, party text, party_id uuid, share numeric, teu numeric, revenue jsonb, cost jsonb, gp jsonb, proforma jsonb)
language sql stable security definer set search_path to 'public' as $$
  with bp as (select * from public.fin_booking_profit(p_company, p_from, p_to)),
  rev as (
    select l.booking_id, l.party, l.party_id,
           public.fin_m(sum(l.inr), sum(l.usd), sum(l.amount) filter (where l.currency = 'USD'), count(*) filter (where l.inr is null or l.usd is null)) as m,
           coalesce(sum(l.inr), 0) as inr
      from public._fin_lines(public.fin_tenants(p_company)) l
     where l.kind = 'revenue' and l.booking_id in (select bp.booking_id from bp)
     group by l.booking_id, l.party, l.party_id),
  tot as (select rev.booking_id, sum(rev.inr) as inr, count(*) as n from rev group by rev.booking_id),
  parts as (
    select rev.booking_id, rev.party, rev.party_id, rev.m,
           case when tot.inr <> 0 then rev.inr / tot.inr else 1.0 / tot.n end as share
      from rev join tot on tot.booking_id = rev.booking_id
    union all
    select bp.booking_id, bp.customer, bp.customer_id, public.fin_m(0, 0, 0, 0), 1.0
      from bp where not exists (select 1 from rev where rev.booking_id = bp.booking_id))
  select p.booking_id, p.party, p.party_id, p.share, bp.teu * p.share, p.m, public.fin_m_scale(bp.cost, p.share),
         public.fin_m_sub(p.m, public.fin_m_scale(bp.cost, p.share)), public.fin_m_scale(bp.proforma, p.share)
    from parts p join bp on bp.booking_id = p.booking_id
$$;
revoke all on function public._fin_party_split(text, date, date) from public, anon, authenticated;

-- ── Profit by month (all companies asked for, added together) ──────────────────────────────────────────────────────────────────
create or replace function public.fin_profit_by_month(p_company text, p_from date, p_to date)
returns table (month date, bookings int, teu numeric, revenue jsonb, cost jsonb, gp jsonb, est_gp jsonb, proforma jsonb, rebate jsonb, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  select r.profit_month, count(*)::int, sum(r.teu), public.fin_m_sum(r.revenue), public.fin_m_sum(r.cost), public.fin_m_sum(r.gp), public.fin_m_sum(r.est_gp),
         public.fin_m_sum(r.proforma), public.fin_m_sum(r.rebate), array_agg(r.booking_id order by r.ref)
    from public.fin_booking_profit(p_company, p_from, p_to) r
   group by r.profit_month order by r.profit_month
$$;

-- ── Sales ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_sales(p_company text, p_from date, p_to date, p_by text)
returns table (key text, bookings int, teu numeric, revenue jsonb, gp jsonb, proforma jsonb, booking_ids uuid[])
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(p_by, '') not in ('customer', 'service', 'lane', 'agent') then
    raise exception 'Sales can be shown by customer, service, lane or agent.' using errcode = 'invalid_parameter_value';
  end if;
  if p_by = 'customer' then
    return query
    select x.party, count(distinct x.booking_id)::int, round(sum(x.teu), 2), public.fin_m_sum(x.revenue), public.fin_m_sum(x.gp), public.fin_m_sum(x.proforma),
           array_agg(distinct x.booking_id)
      from public._fin_party_split(p_company, p_from, p_to) x
     group by x.party order by public.fin_inr(public.fin_m_sum(x.revenue)) desc, x.party;
  else
    return query
    select case p_by when 'service' then r.service when 'lane' then r.lane else r.agent end, count(*)::int, sum(r.teu),
           public.fin_m_sum(r.revenue), public.fin_m_sum(r.gp), public.fin_m_sum(r.proforma), array_agg(r.booking_id order by r.ref)
      from public.fin_booking_profit(p_company, p_from, p_to) r
     group by 1 order by public.fin_inr(public.fin_m_sum(r.revenue)) desc, 1;
  end if;
end $$;

-- ── Customer profitability (by invoice party) ───────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_customer_profit(p_company text, p_from date, p_to date)
returns table (customer text, customer_id uuid, bookings int, teu numeric, revenue jsonb, gp jsonb, margin_pct numeric, overdue jsonb, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  with s as (
    select x.party, (array_agg(x.party_id) filter (where x.party_id is not null))[1] as party_id, count(distinct x.booking_id)::int as n,
           round(sum(x.teu), 2) as teu, public.fin_m_sum(x.revenue) as rev, public.fin_m_sum(x.gp) as gp, array_agg(distinct x.booking_id) as ids
      from public._fin_party_split(p_company, p_from, p_to) x group by x.party),
  od as (
    select o.party, public.fin_m_sum(o.balance_money) as m
      from public.fin_open_receivables(p_company, least(coalesce(p_to, current_date), current_date)) o
     where o.due_date < least(coalesce(p_to, current_date), current_date)
     group by o.party)
  select s.party, s.party_id, s.n, s.teu, s.rev, s.gp,
         case when public.fin_inr(s.rev) <> 0 then round(public.fin_inr(s.gp) / public.fin_inr(s.rev) * 100, 1) end,
         coalesce(od.m, public.fin_m(0, 0, 0, 0)), s.ids
    from s left join od on od.party = s.party
   order by public.fin_inr(s.gp) desc, s.party
$$;

-- ── Agents ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_agent_profit(p_company text, p_from date, p_to date)
returns table (agent_id text, agent text, bookings int, teu numeric, gp jsonb, est_gp jsonb, rebate jsonb, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  select r.agent_id, min(r.agent), count(*)::int, sum(r.teu), public.fin_m_sum(r.gp), public.fin_m_sum(r.est_gp), public.fin_m_sum(r.rebate), array_agg(r.booking_id order by r.ref)
    from public.fin_booking_profit(p_company, p_from, p_to) r
   group by r.agent_id, case when r.agent_id is null then r.agent end
   order by public.fin_inr(public.fin_m_sum(r.gp)) desc, 2
$$;

-- R8, line by line: the same rows the agent SOA (0853) bills as its debit note
create or replace function public.fin_rebates(p_company text, p_from date, p_to date)
returns table (booking_id uuid, ref text, profit_month date, agent_id text, agent text, line_name text, container_type text, containers numeric, currency text,
               prepaid boolean, paid_to_line jsonb, buy jsonb, rebate jsonb)
language sql stable security definer set search_path to 'public' as $$
  with bp as (select * from public.fin_booking_profit(p_company, p_from, p_to)),
  l as (select * from public._fin_lines(public.fin_tenants(p_company)) y where y.kind in ('est_paid', 'est_buy', 'est_rebate') and y.booking_id in (select bp.booking_id from bp))
  select bp.booking_id, bp.ref, bp.profit_month, bp.agent_id, bp.agent, coalesce(nullif(trim(s.line_name), ''), '—'), l.doc_no, max(l.qty), min(l.currency), bp.prepaid,
         public.fin_m(sum(l.inr) filter (where l.kind = 'est_paid'), sum(l.usd) filter (where l.kind = 'est_paid'), sum(l.amount) filter (where l.kind = 'est_paid' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_paid' and (l.inr is null or l.usd is null))),
         public.fin_m(sum(l.inr) filter (where l.kind = 'est_buy'), sum(l.usd) filter (where l.kind = 'est_buy'), sum(l.amount) filter (where l.kind = 'est_buy' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_buy' and (l.inr is null or l.usd is null))),
         public.fin_m(sum(l.inr) filter (where l.kind = 'est_rebate'), sum(l.usd) filter (where l.kind = 'est_rebate'), sum(l.amount) filter (where l.kind = 'est_rebate' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_rebate' and (l.inr is null or l.usd is null)))
    from l join bp on bp.booking_id = l.booking_id
    left join public.ff_shipments s on s.id = bp.booking_id
   group by bp.booking_id, bp.ref, bp.profit_month, bp.agent_id, bp.agent, s.line_name, l.doc_no, bp.prepaid
   order by bp.profit_month, bp.ref, l.doc_no
$$;

-- ── GP per TEU ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_gp_per_teu(p_company text, p_from date, p_to date, p_by text)
returns table (key text, teu numeric, gp jsonb, gp_per_teu jsonb, booking_ids uuid[])
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(p_by, '') not in ('month', 'customer', 'lane', 'service', 'agent') then
    raise exception 'GP per TEU can be shown by month, customer, lane, service or agent.' using errcode = 'invalid_parameter_value';
  end if;
  if p_by = 'customer' then
    return query
    select x.party, round(sum(x.teu), 2), public.fin_m_sum(x.gp), public.fin_m_div(public.fin_m_sum(x.gp), sum(x.teu)), array_agg(distinct x.booking_id)
      from public._fin_party_split(p_company, p_from, p_to) x group by x.party order by 1;
  else
    return query
    select case p_by when 'month' then to_char(r.profit_month, 'YYYY-MM') when 'lane' then r.lane when 'service' then r.service else r.agent end,
           sum(r.teu), public.fin_m_sum(r.gp), public.fin_m_div(public.fin_m_sum(r.gp), sum(r.teu)), array_agg(r.booking_id order by r.ref)
      from public.fin_booking_profit(p_company, p_from, p_to) r group by 1 order by 1;
  end if;
end $$;

-- ── Leakage: where profit is slipping or can't be counted yet ───────────────────────────────────────────────────────────────────
create or replace function public.fin_leakage(p_company text, p_from date, p_to date)
returns table (booking_id uuid, ref text, customer text, kind text, detail text, amount jsonb)
language sql stable security definer set search_path to 'public' as $$
  with bp as (select * from public.fin_booking_profit(p_company, p_from, p_to)),
  nomonth as (
    -- made in the period, with no issued Tax Invoice and no ETA: in no profit month at all (R6)
    select b.booking_id, b.ref, b.booking_customer from public._fin_bookings(public.fin_tenants(p_company)) b
     where b.profit_month is null and b.status !~* 'cancel'
       and (p_from is null or b.made >= date_trunc('month', p_from)::date)
       and (p_to is null or b.made < (date_trunc('month', p_to) + interval '1 month')::date))
  select n.booking_id, n.ref, n.booking_customer, 'No profit month', 'No issued Tax Invoice and no ETA, so it is in no month''s profit', public.fin_m(0, 0, 0, 0) from nomonth n
  union all
  select r.booking_id, r.ref, r.customer, 'Billed on proforma only', 'A proforma but no issued Tax Invoice or Debit Note', r.proforma
    from bp r where public.fin_inr(r.proforma) <> 0 and public.fin_inr(r.revenue) = 0
  union all
  select r.booking_id, r.ref, r.customer, 'Cost but no invoice', 'Bills matched in Zoho, nothing issued to the customer', r.cost
    from bp r where public.fin_inr(r.cost) <> 0 and public.fin_inr(r.revenue) = 0 and public.fin_inr(r.proforma) = 0
  union all
  select r.booking_id, r.ref, r.customer, 'Bill not matched in Zoho', r.unmatched_bills || case when r.unmatched_bills = 1 then ' bill is' else ' bills are' end || ' left out of cost', r.unmatched_cost
    from bp r where r.unmatched_bills > 0
  union all
  select r.booking_id, r.ref, r.customer, 'Loss-making', 'Issued documents less matched bills is below zero', r.gp
    from bp r where r.has_actual and public.fin_inr(r.gp) < 0
  union all
  select r.booking_id, r.ref, r.customer, 'No exchange rate',
         x.n || case when x.n = 1 then ' line has' else ' lines have' end || ' no rate for its day in Exchange rates, so it is left out', public.fin_m(0, 0, 0, x.n)
    from bp r cross join lateral (select coalesce((r.revenue->>'no_rate')::int, 0) + coalesce((r.cost->>'no_rate')::int, 0) + coalesce((r.est_revenue->>'no_rate')::int, 0)
                                        + coalesce((r.est_cost->>'no_rate')::int, 0) + coalesce((r.proforma->>'no_rate')::int, 0) as n) x
   where x.n > 0
   order by 2, 4
$$;

-- ── Cash forecast: open receivables in, open payables out, by due week ─────────────────────────────────────────────────────────
create or replace function public.fin_cash_forecast(p_company text, p_today date, p_weeks int default 8)
returns table (week_start date, inflow jsonb, outflow jsonb, net jsonb, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  with w0 as (select date_trunc('week', p_today)::date as d),
  io as (
    select case when o.due_date is null then null else greatest(date_trunc('week', o.due_date)::date, (select d from w0)) end as wk, o.balance_money as i, null::jsonb as o, o.booking_id
      from public.fin_open_receivables(p_company, p_today) o
    union all
    select case when p.due_date is null then null else greatest(date_trunc('week', p.due_date)::date, (select d from w0)) end, null, p.balance_money, p.booking_id
      from public.fin_open_payables(p_company, p_today) p)
  select io.wk, coalesce(public.fin_m_sum(io.i) filter (where io.i is not null), public.fin_m(0, 0, 0, 0)),
         coalesce(public.fin_m_sum(io.o) filter (where io.o is not null), public.fin_m(0, 0, 0, 0)),
         public.fin_m_sub(coalesce(public.fin_m_sum(io.i) filter (where io.i is not null), public.fin_m(0, 0, 0, 0)), coalesce(public.fin_m_sum(io.o) filter (where io.o is not null), public.fin_m(0, 0, 0, 0))),
         array_remove(array_agg(distinct io.booking_id), null)
    from io
   where io.wk is null or io.wk < (select d from w0) + 7 * greatest(coalesce(p_weeks, 8), 1)
   group by io.wk order by io.wk nulls last
$$;

-- ── Margin alerts ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.fin_margin_alerts(p_company text, p_from date, p_to date, p_min_pct numeric default 10)
returns table (booking_id uuid, ref text, customer text, est_margin_pct numeric, actual_margin_pct numeric, gp jsonb, est_gp jsonb, reason text)
language sql stable security definer set search_path to 'public' as $$
  with r as (
    select b.*, case when public.fin_inr(b.est_revenue) <> 0 then round(public.fin_inr(b.est_gp) / public.fin_inr(b.est_revenue) * 100, 1) end as em,
           case when public.fin_inr(b.revenue) <> 0 then round(public.fin_inr(b.gp) / public.fin_inr(b.revenue) * 100, 1) end as am
      from public.fin_booking_profit(p_company, p_from, p_to) b)
  select r.booking_id, r.ref, r.customer, r.em, r.am, r.gp, r.est_gp,
         case when r.am is not null and public.fin_inr(r.gp) < 0 then 'Loss on issued documents'
              when r.am is not null and r.am < coalesce(p_min_pct, 10) then 'Margin below ' || coalesce(p_min_pct, 10) || '%'
              when r.am is not null and public.fin_inr(r.est_gp) > 0 and public.fin_inr(r.gp) < public.fin_inr(r.est_gp) * 0.8 then 'GP more than 20% below the estimate'
              when r.am is null and r.em is not null and r.em < coalesce(p_min_pct, 10) then 'Estimated margin below ' || coalesce(p_min_pct, 10) || '%'
         end
    from r
   where (r.am is not null and (public.fin_inr(r.gp) < 0 or r.am < coalesce(p_min_pct, 10) or (public.fin_inr(r.est_gp) > 0 and public.fin_inr(r.gp) < public.fin_inr(r.est_gp) * 0.8)))
      or (r.am is null and r.em is not null and r.em < coalesce(p_min_pct, 10))
   order by coalesce(r.am, r.em), r.ref
$$;

-- ── Agent scorecard ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- SOA open: months not yet Completed, valued at that day's rate on the day the SOA was sent (else finalised, else the month's last day).
create or replace function public.fin_agent_scorecard(p_company text, p_from date, p_to date)
returns table (agent_id text, agent text, bookings int, teu numeric, gp jsonb, rebate jsonb, soa_open jsonb, days_to_settle numeric, booking_ids uuid[])
language sql stable security definer set search_path to 'public' as $$
  with a as (select * from public.fin_agent_profit(p_company, p_from, p_to)),
  soa as (
    select m.agent_id::text as agent_id,
           public.fin_m_sum(case when m.status <> 'Completed' then
             public.fin_m(m.net_payable * public.fin_rate(m.tenant_id, m.currency, d.day),
                          case when m.currency = 'USD' then m.net_payable else m.net_payable * public.fin_rate(m.tenant_id, m.currency, d.day) / public.fin_rate(m.tenant_id, 'USD', d.day) end,
                          case when m.currency = 'USD' then m.net_payable else 0 end,
                          case when public.fin_rate(m.tenant_id, m.currency, d.day) is null or public.fin_rate(m.tenant_id, 'USD', d.day) is null then 1 else 0 end) end) as open_m,
           round(avg(extract(epoch from (m.completed_at - m.sent_at)) / 86400) filter (where m.status = 'Completed' and m.sent_at is not null and m.completed_at >= now() - interval '12 months'), 1) as days
      from public.soa_months m
      cross join lateral (select coalesce((m.sent_at at time zone 'Asia/Kolkata')::date, (m.finalised_at at time zone 'Asia/Kolkata')::date, (m.month + interval '1 month - 1 day')::date) as day) d
     where m.tenant_id = any(public.fin_tenants(p_company)) and m.net_payable is not null
     group by m.agent_id)
  select a.agent_id, a.agent, a.bookings, a.teu, a.gp, a.rebate, coalesce(soa.open_m, public.fin_m(0, 0, 0, 0)), soa.days, a.booking_ids
    from a left join soa on soa.agent_id = a.agent_id
   order by public.fin_inr(a.gp) desc, a.agent
$$;

-- ── Unbilled jobs: sailed, no issued Tax Invoice yet, with the estimated GP that is waiting to be billed ───────────────────────────
-- Bookings made in the period (not cancelled, not child bookings) that have sailed by p_today, or have no sailing date, and have no
-- issued Tax Invoice. A proforma alone still counts as unbilled.
create or replace function public.fin_unbilled_jobs(p_company text, p_from date, p_to date, p_today date)
returns table (booking_id uuid, ref text, company text, customer text, direction text, mode text, lane text, agent text, status text,
               sailed date, made date, days_since_sailing int, has_proforma boolean, est_gp jsonb)
language sql stable security definer set search_path to 'public' as $$
  with b as (
    select x.* from public._fin_bookings(public.fin_tenants(p_company)) x
      join public.ff_shipments s on s.id = x.booking_id
     where s.parent_id is null and x.status !~* 'cancel' and x.first_tax_invoice is null
       and (p_from is null or x.made >= p_from) and (p_to is null or x.made <= p_to)
       and (x.sailed is null or x.sailed <= coalesce(p_today, current_date))),
  l as (select * from public._fin_lines(public.fin_tenants(p_company)) y where y.booking_id in (select b.booking_id from b) and y.kind in ('proforma', 'est_sell', 'est_buy', 'est_rebate'))
  select b.booking_id, b.ref, b.company, b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made,
         case when b.sailed is not null then coalesce(p_today, current_date) - b.sailed end,
         exists (select 1 from l where l.booking_id = b.booking_id and l.kind = 'proforma'),
         public.fin_m(sum(case l.kind when 'est_sell' then l.inr when 'est_buy' then -l.inr when 'est_rebate' then l.inr end),
                      sum(case l.kind when 'est_sell' then l.usd when 'est_buy' then -l.usd when 'est_rebate' then l.usd end),
                      sum(case when l.currency = 'USD' then case l.kind when 'est_sell' then l.amount when 'est_buy' then -l.amount when 'est_rebate' then l.amount end end),
                      count(*) filter (where l.kind like 'est_%' and (l.inr is null or l.usd is null)))
    from b join public.ff_shipments s on s.id = b.booking_id
    left join l on l.booking_id = b.booking_id and l.kind like 'est_%'
   group by b.booking_id, b.ref, b.company, b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made
   order by b.sailed nulls last, b.ref
$$;

-- ── Grants (R11) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'public.fin_profit_by_month(text, date, date)', 'public.fin_sales(text, date, date, text)', 'public.fin_customer_profit(text, date, date)',
    'public.fin_agent_profit(text, date, date)', 'public.fin_rebates(text, date, date)', 'public.fin_gp_per_teu(text, date, date, text)',
    'public.fin_leakage(text, date, date)', 'public.fin_cash_forecast(text, date, int)', 'public.fin_margin_alerts(text, date, date, numeric)',
    'public.fin_agent_scorecard(text, date, date)', 'public.fin_unbilled_jobs(text, date, date, date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
