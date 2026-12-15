-- Undo for 1164 (15 Dec 2026). Puts back the function bodies that were live on Kinetic-ERP-Mumbai just before 1164 ran
-- (read from the live database with pg_get_functiondef), then drops the three helpers 1164 added. Data is not touched:
-- 1164 changed no rows (live had 3 agent rate rows, no rebates and no agent statements when it ran).
-- Rate rows saved after 1164 keep their Payable to line; the old trigger recomputes it as buy + rebate on the next save.
begin;

CREATE OR REPLACE FUNCTION public._fin_core_fin_booking_profit(p_company text, p_from date, p_to date, p_booking uuid DEFAULT NULL::uuid)
 RETURNS TABLE(booking_id uuid, ref text, company_id uuid, company text, profit_month date, customer text, customer_id uuid, booking_customer text, service text, lane text, agent_id text, agent text, containers integer, teu numeric, prepaid boolean, est_revenue jsonb, est_cost jsonb, est_rebate jsonb, est_gp jsonb, revenue jsonb, cost jsonb, gp jsonb, has_actual boolean, proforma jsonb, unmatched_bills integer, unmatched_cost jsonb, paid_to_line jsonb, buy jsonb, rebate jsonb, fx_gain_loss jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid[]; v_one uuid;
begin
  if p_booking is not null then
    select s.tenant_id into v_one from public.ff_shipments s where s.id = p_booking;
    if v_one is null or auth.uid() is null or not (public.is_company_admin(v_one) or public.fin_staff_tenant(v_one)) then
      raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege';
    end if;
    v_t := array[v_one];
  else
    v_t := public.fin_tenants(p_company);
  end if;
  return query
  with b as (
    select * from public._fin_bookings(v_t) x
     where (p_booking is not null and x.booking_id = p_booking)
        or (p_booking is null and x.profit_month is not null
            and (p_from is null or x.profit_month >= date_trunc('month', p_from)::date)
            and (p_to is null or x.profit_month <= date_trunc('month', p_to)::date))),
  l as (select * from public._fin_lines(v_t) y where y.booking_id in (select b.booking_id from b)),
  agg as (
    select l.booking_id,
      public.fin_m(sum(l.inr) filter (where l.kind = 'revenue'), sum(l.usd) filter (where l.kind = 'revenue'), sum(l.amount) filter (where l.kind = 'revenue' and l.currency = 'USD'), count(*) filter (where l.kind = 'revenue' and (l.inr is null or l.usd is null))) as rev,
      public.fin_m(sum(l.inr) filter (where l.kind = 'cost'), sum(l.usd) filter (where l.kind = 'cost'), sum(l.amount) filter (where l.kind = 'cost' and l.currency = 'USD'), count(*) filter (where l.kind = 'cost' and (l.inr is null or l.usd is null))) as cst,
      public.fin_m(sum(l.inr) filter (where l.kind = 'proforma'), sum(l.usd) filter (where l.kind = 'proforma'), sum(l.amount) filter (where l.kind = 'proforma' and l.currency = 'USD'), count(*) filter (where l.kind = 'proforma' and (l.inr is null or l.usd is null))) as pro,
      public.fin_m(sum(l.inr) filter (where l.kind = 'cost_unmatched'), sum(l.usd) filter (where l.kind = 'cost_unmatched'), sum(l.amount) filter (where l.kind = 'cost_unmatched' and l.currency = 'USD'), count(*) filter (where l.kind = 'cost_unmatched' and (l.inr is null or l.usd is null))) as unm,
      count(distinct l.doc_id) filter (where l.kind = 'cost_unmatched')::int as unm_n,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_sell'), sum(l.usd) filter (where l.kind = 'est_sell'), sum(l.amount) filter (where l.kind = 'est_sell' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_sell' and (l.inr is null or l.usd is null))) as es,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_buy'), sum(l.usd) filter (where l.kind = 'est_buy'), sum(l.amount) filter (where l.kind = 'est_buy' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_buy' and (l.inr is null or l.usd is null))) as eb,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_paid'), sum(l.usd) filter (where l.kind = 'est_paid'), sum(l.amount) filter (where l.kind = 'est_paid' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_paid' and (l.inr is null or l.usd is null))) as ep,
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_rebate'), sum(l.usd) filter (where l.kind = 'est_rebate'), sum(l.amount) filter (where l.kind = 'est_rebate' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_rebate' and (l.inr is null or l.usd is null))) as er,
      bool_or(l.kind in ('revenue', 'cost')) as has_act
    from l group by l.booking_id),
  party as (
    select distinct on (l.booking_id) l.booking_id, l.party_id, l.party
      from l where l.kind = 'revenue'
     group by l.booking_id, l.party_id, l.party
     order by l.booking_id, sum(coalesce(l.inr, 0)) desc, l.party),
  fx as (
    select f.booking_id, public.fin_m(sum(f.gain_inr), sum(f.gain_inr / f.usd_rate), 0, count(*) filter (where f.gain_inr is null or f.usd_rate is null)) as g
      from public._fin_fx(v_t) f where f.booking_id in (select b.booking_id from b) group by f.booking_id)
  select b.booking_id, b.ref, b.tenant_id, b.company, b.profit_month, coalesce(p.party, b.booking_customer), p.party_id, b.booking_customer,
         b.service, b.lane, b.agent_id, b.agent, b.containers, b.teu, b.prepaid,
         coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.er, public.fin_m(0, 0, 0, 0)),
         public.fin_m_add(public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0))), coalesce(a.er, public.fin_m(0, 0, 0, 0))),
         coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0)),
         public.fin_m_sub(coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0))), coalesce(a.has_act, false),
         coalesce(a.pro, public.fin_m(0, 0, 0, 0)), coalesce(a.unm_n, 0), coalesce(a.unm, public.fin_m(0, 0, 0, 0)),
         coalesce(a.ep, public.fin_m(0, 0, 0, 0)), coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.er, public.fin_m(0, 0, 0, 0)),
         coalesce(fx.g, public.fin_m(0, 0, 0, 0))
    from b
    left join agg a on a.booking_id = b.booking_id
    left join party p on p.booking_id = b.booking_id
    left join fx on fx.booking_id = b.booking_id
   where p_booking is not null or a.booking_id is not null
   order by b.profit_month, b.ref;
end $function$;

CREATE OR REPLACE FUNCTION public._fin_core_fin_unbilled_jobs(p_company text, p_from date, p_to date, p_today date)
 RETURNS TABLE(booking_id uuid, ref text, company text, customer text, direction text, mode text, lane text, agent text, status text, sailed date, made date, days_since_sailing integer, has_proforma boolean, est_gp jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public._fin_lines(p_tenants uuid[])
 RETURNS TABLE(booking_id uuid, tenant_id uuid, kind text, doc_id uuid, doc_no text, party_id uuid, party text, day date, currency text, amount numeric, qty numeric, inr numeric, usd numeric, detail text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with b as (select * from public._fin_bookings(p_tenants)),
  docs as (
    select i.ff_shipment_id as bid, i.tenant_id, case when i.doc_kind = 'Proforma' then 'proforma' else 'revenue' end as kind, i.id as doc_id,
           coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.zoho_invoice_number, ''), nullif(i.proforma_no, ''), '—') as doc_no,
           i.party_id, coalesce(nullif(trim(i.party_name), ''), 'Unknown') as party, i.invoice_date as day,
           case when l.inr_amount is null then coalesce(i.currency, 'INR') else coalesce(l.currency, 'INR') end as currency,
           (case when i.doc_kind = 'Credit Note' then -1 else 1 end) *
           case when l.inr_amount is null then coalesce(nullif(l.amount, 0), l.qty * l.rate) - coalesce(l.discount, 0)
                else l.qty * l.rate * (1 - coalesce(l.discount_pct, case when l.amount > 0 then l.discount / l.amount * 100 else 0 end) / 100) end as amount,
           null::numeric as qty, i.doc_kind as detail
      from public.invoices i
      join public.invoice_lines l on l.invoice_id = i.id
     where i.tenant_id = any(p_tenants) and i.ff_shipment_id in (select b.booking_id from b) and i.type = 'AR'
       and ((i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note')
             and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test))
         or (i.doc_kind = 'Proforma' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
             and coalesce(i.status, '') not in ('Cancelled', 'Void')))),
  bills as (
    select v.ff_shipment_id as bid, v.tenant_id, case when public.fin_bill_matched(v.id) then 'cost' else 'cost_unmatched' end as kind, v.id as doc_id,
           coalesce(nullif(v.bill_no, ''), '—') as doc_no, null::uuid as party_id, coalesce(nullif(trim(v.vendor_name), ''), 'Unknown') as party, v.bill_date as day,
           coalesce(v.currency, 'INR') as currency, v.amount, null::numeric as qty, v.status as detail
      from public.vendor_bills v
     where v.tenant_id = any(p_tenants) and v.ff_shipment_id in (select b.booking_id from b) and coalesce(v.status, '') <> 'Rejected'),
  est as (
    select r.ff_shipment_id as bid, b.tenant_id, k.kind, r.id as doc_id, r.container_type as doc_no, null::uuid as party_id, b.agent as party,
           coalesce(b.profit_day, b.made) as day, coalesce(r.currency, 'USD') as currency, k.amount, q.n as qty, r.container_type || ' x ' || q.n as detail
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
      cross join lateral (values
        ('est_sell', q.n * r.sell_rate),
        ('est_buy', q.n * r.buy_rate),
        ('est_paid', q.n * coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate)),
        ('est_rebate', case when b.prepaid then 0 else q.n * (coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate) - r.buy_rate) end)) k(kind, amount)
     where q.n > 0),
  allx as (select * from docs union all select * from bills union all select * from est)
  select x.bid, x.tenant_id, x.kind, x.doc_id, x.doc_no, x.party_id, x.party, x.day, x.currency, x.amount, x.qty,
         case when x.currency = 'INR' then x.amount else x.amount * rc.r end as inr,
         case when x.currency = 'USD' then x.amount when ru.r is not null then (case when x.currency = 'INR' then x.amount else x.amount * rc.r end) / ru.r end as usd,
         x.detail
    from allx x
    cross join lateral (select case when x.kind like 'est\_%' then public.fin_rate_est(x.tenant_id, x.currency, x.day) else public.fin_rate(x.tenant_id, x.currency, x.day) end as r) rc
    cross join lateral (select case when x.kind like 'est\_%' then public.fin_rate_est(x.tenant_id, 'USD', x.day) else public.fin_rate(x.tenant_id, 'USD', x.day) end as r) ru
$function$;

CREATE OR REPLACE FUNCTION public._stmt_fig(p_ship uuid)
 RETURNS TABLE(sell_usd numeric, buy_usd numeric, rebate_usd numeric, containers integer, fx numeric, fx_date date, unconverted boolean, missing boolean, req date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_d date; v_fx numeric; v_fd date;
begin
  v_d := public.booking_request_date(p_ship);
  select u.rate, u.rate_date into v_fx, v_fd from public.usd_rate_on(v_d) u;
  return query
  select
    coalesce(sum(case when r.currency = 'USD' then q.n * r.sell_rate when v_fx is not null then q.n * r.sell_rate / v_fx else 0 end), 0),
    coalesce(sum(case when r.currency = 'USD' then q.n * r.buy_rate when v_fx is not null then q.n * r.buy_rate / v_fx else 0 end), 0),
    coalesce(sum(case when r.currency = 'USD' then q.n * r.rebate_rate when v_fx is not null then q.n * r.rebate_rate / v_fx else 0 end), 0),
    (select count(*)::int from public.ff_containers c where c.ff_shipment_id = p_ship),
    v_fx, v_fd,
    coalesce(bool_or(r.currency = 'INR' and v_fx is null and (r.sell_rate + r.buy_rate + r.rebate_rate) > 0), false),
    exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type is not null and c.size_type <> ''
              and not exists (select 1 from public.ff_agent_rates x where x.ff_shipment_id = p_ship and x.container_type = c.size_type and (x.sell_rate + x.buy_rate + x.rebate_rate) > 0)),
    v_d
  from public.ff_agent_rates r
  join (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = p_ship group by c.size_type) q on q.t = r.container_type
  where r.ff_shipment_id = p_ship;
end $function$;

CREATE OR REPLACE FUNCTION public._stmt_rows(p_stmt uuid)
 RETURNS TABLE(ship uuid, ref text, btype text, customer text, shipper text, pol text, pod text, req date, included boolean, reason text, containers_txt text, n_cont integer, sell numeric, buy numeric, rebate numeric, profit numeric, fx numeric, on_hold boolean, cancelled boolean, missing boolean, unconverted boolean, other_soa text, changed boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st public.agent_statements%rowtype;
begin
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  return query
  select s.id, s.ref, s.booking_type, s.customer_name, s.shipper, coalesce(s.port_of_loading, s.origin), s.destination, f.req, b.included, b.exclude_reason,
    (select string_agg(q.n || '×' || q.t, ', ' order by q.t) from (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = s.id and c.size_type is not null group by c.size_type) q),
    case when st.status = 'Finalised' then coalesce(b.snap_containers, f.containers) else f.containers end,
    case when st.status = 'Finalised' and b.snap_sell is not null then b.snap_sell else f.sell_usd end,
    case when st.status = 'Finalised' and b.snap_buy is not null then b.snap_buy else f.buy_usd end,
    case when st.status = 'Finalised' and b.snap_rebate is not null then b.snap_rebate else f.rebate_usd end,
    case when st.status = 'Finalised' and b.snap_profit is not null then b.snap_profit else f.sell_usd + f.rebate_usd - f.buy_usd end,
    case when st.status = 'Finalised' and b.snap_fx is not null then b.snap_fx else f.fx end,
    coalesce(s.on_hold, false), s.cancelled_at is not null, f.missing, f.unconverted,
    (select st2.number from public.agent_statement_bookings b2 join public.agent_statements st2 on st2.id = b2.statement_id
      where b2.ff_shipment_id = s.id and b2.included and st2.status = 'Finalised' and st2.id <> p_stmt and st2.tenant_id = st.tenant_id limit 1),
    (st.status = 'Finalised' and b.snap_profit is not null and (
        abs((f.sell_usd + f.rebate_usd - f.buy_usd) - b.snap_profit) > 0.005 or abs(f.sell_usd - b.snap_sell) > 0.005 or abs(f.buy_usd - b.snap_buy) > 0.005 or abs(f.rebate_usd - b.snap_rebate) > 0.005
        or f.containers is distinct from b.snap_containers
        or (coalesce(s.on_hold, false) and not coalesce(b.snap_hold, false)) or (s.cancelled_at is not null and not coalesce(b.snap_cancelled, false))))
  from public.agent_statement_bookings b
  join public.ff_shipments s on s.id = b.ff_shipment_id
  cross join lateral public._stmt_fig(s.id) f
  where b.statement_id = p_stmt
  order by s.booking_type, s.ref;
end $function$;

CREATE OR REPLACE FUNCTION public.agent_report_money(p_agent uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(ship uuid, agent_id uuid, agent text, req date, sell_usd numeric, buy_usd numeric, rebate_usd numeric, profit_usd numeric, unconverted boolean, missing boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.stmt_admin('agents.money_totals.view');
  return query
  select s.id, s.agent_ref, a.name, f.req, f.sell_usd, f.buy_usd, f.rebate_usd, f.sell_usd + f.rebate_usd - f.buy_usd, f.unconverted, f.missing
    from public.ff_shipments s
    join public.agents a on a.id = s.agent_ref
    cross join lateral public._stmt_fig(s.id) f
   where s.tenant_id = public.auth_tenant_id() and s.agent_ref is not null and (p_agent is null or s.agent_ref = p_agent)
     and s.deleted_at is null and coalesce(s.is_test, false) = false and s.parent_id is null and s.cancelled_at is null
     and (p_from is null or f.req >= p_from) and (p_to is null or f.req <= p_to);
end $function$;

drop function if exists public.agent_soa_month_total(uuid, date);
drop function if exists public.agent_soa_month(uuid, date);

CREATE OR REPLACE FUNCTION public.agent_soa_month(p_agent uuid, p_month date)
 RETURNS TABLE(line_no integer, row_kind text, booking_id uuid, ref text, bl_no text, lane text, vessel text, made date, sizes text, containers integer, currency text, buy numeric, paid_to_line numeric, rebate numeric, paid_to_agent numeric, debit_note numeric, narration text, extra_id uuid, bill_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare v_t uuid := public._soa_agent_tenant(p_agent); v_m date := date_trunc('month', p_month)::date;
begin
  return query
  with b as (
    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from public._fin_bookings(array[v_t]) x
      join public.ff_shipments s on s.id = x.booking_id
     where s.agent_ref = p_agent and x.made >= v_m and x.made < (v_m + interval '1 month')::date),
  rates as (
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
  head as (
    select b.*, coalesce(rt.cur, 'USD') as cur, rt.sizes, coalesce(rt.n, b.containers) as n, coalesce(rt.buy, 0) as buy, coalesce(rt.paid, 0) as paid
      from b left join rates rt on rt.bid = b.booking_id),
  agent_bills as (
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
    select h.made as k1, h.ref as k2, 0 as k3, 0 as k4, h.cur as k5,
           case when h.prepaid then 'Prepaid booking' else 'Booking' end as kind, h.booking_id, h.ref, h.lane, h.made, h.sizes, h.n, h.cur,
           h.buy, h.paid, case when h.prepaid then 0::numeric else round(h.paid - h.buy, 2) end as rebate, null::numeric as to_agent,
           case when h.prepaid then 0::numeric else round(h.paid - h.buy, 2) end as dn, null::text as what, null::uuid as xid, null::uuid as billid
      from head h
    union all
    select b.made, b.ref, 1, ab.ln, ab.cur, 'Paid to agent', b.booking_id, b.ref, b.lane, b.made, null, null, ab.cur,
           null, null, null, round(ab.amount, 2), null, ab.what, null, ab.bid_bill
      from agent_bills ab join b on b.booking_id = ab.bid
    union all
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
end $function$;

CREATE OR REPLACE FUNCTION public.agent_soa_month_total(p_agent uuid, p_month date)
 RETURNS TABLE(currency text, bookings integer, containers integer, buy numeric, paid_to_line numeric, rebate numeric, extra_charges numeric, debit_note numeric, paid_to_agent numeric, net numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;

do $$
declare f text;
begin
  foreach f in array array['public.agent_soa_month(uuid, date)', 'public.agent_soa_month_total(uuid, date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

CREATE OR REPLACE FUNCTION public.save_agent_rates(p_ship uuid, p_rows jsonb, p_expected text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); r jsonb; v_type text; v_cur text; v_old record; v_qty int; v_new boolean;
begin
  if not public.acc_gate('rb.rates.agent.use', (public.auth_role() = 'admin')) then raise exception 'You cannot change the agent rates.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments s where s.id = p_ship and s.tenant_id = v_t and public.ff_rules_tenant(s.tenant_id)) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  select max(updated_at)::text into v_cur from public.ff_agent_rates where ff_shipment_id = p_ship;
  if v_cur is distinct from p_expected then raise exception 'Someone saved these agent rates since you opened them. Reload the booking and apply your change again.' using errcode = 'serialization_failure'; end if;
  delete from public.ff_agent_rates where ff_shipment_id = p_ship and container_type not in (select x->>'container_type' from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_type := nullif(trim(r->>'container_type'), '');
    if v_type is null then continue; end if;
    if coalesce(r->>'currency', 'USD') not in ('USD', 'INR') then raise exception 'Currency must be USD or INR.' using errcode = 'check_violation'; end if;
    if public.ff_rules_tenant(v_t) then
      select coalesce(sum(b.n), 0)::int into v_qty from public.rks_booking_box_types(p_ship) b where b.size_type = v_type;
    else
      select count(*) into v_qty from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = v_type;
    end if;
    select * into v_old from public.ff_agent_rates where ff_shipment_id = p_ship and container_type = v_type;
    v_new := not found;
    insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split)
    values (v_t, p_ship, v_type, coalesce(r->>'currency', 'USD'), coalesce((r->>'sell_rate')::numeric, 0), coalesce((r->>'buy_rate')::numeric, 0), coalesce((r->>'rebate_rate')::numeric, 0), v_qty, false)
    on conflict (ff_shipment_id, container_type) do update
      set currency = excluded.currency, sell_rate = excluded.sell_rate, buy_rate = excluded.buy_rate, rebate_rate = excluded.rebate_rate,
          saved_qty = excluded.saved_qty,
          check_split = case when (ff_agent_rates.currency, ff_agent_rates.sell_rate, ff_agent_rates.buy_rate, ff_agent_rates.rebate_rate)
                               is distinct from (excluded.currency, excluded.sell_rate, excluded.buy_rate, excluded.rebate_rate) then false else ff_agent_rates.check_split end,
          updated_at = case when (ff_agent_rates.currency, ff_agent_rates.sell_rate, ff_agent_rates.buy_rate, ff_agent_rates.rebate_rate, ff_agent_rates.saved_qty, ff_agent_rates.check_split)
                              is distinct from (excluded.currency, excluded.sell_rate, excluded.buy_rate, excluded.rebate_rate, excluded.saved_qty, false) then now() else ff_agent_rates.updated_at end;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.statement_booking_view(p_ship uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; f record;
begin
  perform public.stmt_admin('soa.page.view');
  select * into s from public.ff_shipments where id = p_ship and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select * into f from public._stmt_fig(p_ship);
  return jsonb_build_object(
    'ref', s.ref, 'type', s.booking_type, 'customer', s.customer_name, 'shipper', s.shipper, 'consignee', s.consignee, 'notify', s.notify_party, 'agent', (select name from public.agents where id = s.agent_ref),
    'pol', coalesce(s.port_of_loading, s.origin), 'pod', s.destination, 'fpod', s.fpod, 'line', s.line_name, 'line_booking_no', s.line_booking_no, 'vessel', s.vessel_name, 'voyage', s.voyage_no,
    'etd', s.etd, 'eta', s.eta, 'mbl', s.mbl_no, 'hbl', s.hbl_no, 'on_hold', coalesce(s.on_hold, false), 'request_date', f.req,
    'fx_rate', f.fx, 'fx_date', f.fx_date,
    'containers', coalesce((select jsonb_agg(jsonb_build_object('no', c.container_no, 'type', c.size_type) order by c.container_no) from public.ff_containers c where c.ff_shipment_id = p_ship), '[]'::jsonb),
    'rates', coalesce((select jsonb_agg(jsonb_build_object('type', r.container_type, 'currency', r.currency, 'sell', r.sell_rate, 'buy', r.buy_rate, 'rebate', r.rebate_rate,
              'qty', (select count(*) from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = r.container_type)) order by r.container_type) from public.ff_agent_rates r where r.ff_shipment_id = p_ship), '[]'::jsonb),
    'sell_usd', f.sell_usd, 'buy_usd', f.buy_usd, 'rebate_usd', f.rebate_usd, 'profit_usd', f.sell_usd + f.rebate_usd - f.buy_usd);
end $function$;

CREATE OR REPLACE FUNCTION public.statement_get(p_stmt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare st public.agent_statements%rowtype; ag public.agents%rowtype; t record; v_rows jsonb; v_check numeric; v_pending uuid;
begin
  perform public.stmt_admin('soa.page.view');
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select * into ag from public.agents where id = st.agent_id;
  select * into t from public._stmt_totals(p_stmt);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.btype, r.ref), '[]'::jsonb) into v_rows from public._stmt_rows(p_stmt) r;
  if st.status = 'Draft' then
    select coalesce(sum(q.n * (x.sell_rate + x.rebate_rate - x.buy_rate) / case when x.currency = 'USD' then 1 else coalesce(u.rate, 1e12) end), 0) into v_check
      from public.agent_statement_bookings b
      join public.ff_agent_rates x on x.ff_shipment_id = b.ff_shipment_id
      join (select c.ff_shipment_id sid, c.size_type ty, count(*) n from public.ff_containers c group by 1, 2) q on q.sid = x.ff_shipment_id and q.ty = x.container_type
      left join lateral public.usd_rate_on(public.booking_request_date(b.ff_shipment_id)) u on true
     where b.statement_id = p_stmt and b.included;
  else
    select coalesce(sum(snap_profit), 0) into v_check from public.agent_statement_bookings where statement_id = p_stmt and included;
  end if;
  select id into v_pending from public.approvals where entity_type = 'statement_reopen' and entity_id = p_stmt::text and status = 'Pending' limit 1;
  return jsonb_build_object(
    'id', st.id, 'agent_id', st.agent_id, 'agent', ag.name, 'agent_code', ag.code, 'from', st.period_from, 'to', st.period_to, 'status', st.status, 'number', st.number,
    'opening', t.opening, 'charges', t.charges, 'import_sub', t.import_sub, 'export_sub', t.export_sub, 'adjustments', t.adjustments, 'payments', t.payments, 'closing', t.closing,
    'check_total', v_check, 'check_diff', t.charges - v_check, 'created_by', st.created_by_name, 'created_at', st.created_at, 'finalised_by', st.finalised_by_name, 'finalised_at', st.finalised_at,
    'reopened_count', st.reopened_count, 'reopen_pending', v_pending is not null,
    'rows', v_rows,
    'adjustments_list', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.agent_statement_adjustments a where a.statement_id = p_stmt), '[]'::jsonb),
    'payments_list', coalesce((select jsonb_agg(to_jsonb(p) order by p.paid_on, p.created_at) from public.agent_statement_payments p where p.statement_id = p_stmt), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.at desc) from public.agent_statement_log l where l.statement_id = p_stmt), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.tg_agent_rates_line_paid()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'INSERT' then
    if new.line_paid_rate is not null then new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
    else new.line_paid_rate := new.buy_rate + new.rebate_rate; end if;
  elsif new.line_paid_rate is distinct from old.line_paid_rate and new.line_paid_rate is not null then
    new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
  elsif new.buy_rate is distinct from old.buy_rate or new.rebate_rate is distinct from old.rebate_rate then
    new.line_paid_rate := new.buy_rate + new.rebate_rate;
  end if;
  return new;
end $function$;

drop function if exists public.agent_ship_rebate(uuid, numeric, numeric, numeric);
drop function if exists public.booking_prepaid(uuid);
drop function if exists public.agent_rate_rebate(numeric, numeric, numeric);

commit;
