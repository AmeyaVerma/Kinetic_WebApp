-- 4083 (kr/158, siddharth's changes of January 2027, nos. 4, 5, 6, 16 and 25). RKS and Kinetic, freight forwarding and NVOCC.
-- Profit counts only from closed shipments, in the month the shipment was closed, on every screen and report. One rule for all of them: _book_profit().
--   Freight   = (final sell - incentive - buy) x containers, from the rates card. The rebate is not a cost: it is the agent's credit to us.
--   Local     = local sales - local purchases. The USD charges on a line's invoice are the buy and are left out here; its storage, detention and damage charges are not in the buy and stay a cost.
--   Ancillary = typed by an Admin on the rates card.
-- A closed booking without its sell or its buy is in no figure and is named. One whose local invoices are not all in counts without local profit, and is named.
-- Profit waiting in open bookings is read apart (company_figures) and is never added. USD at the rate of the day the booking closed, so a closed month does not move.
-- After 4082. Undo: 4083_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4083) then raise exception '4083 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4082) then raise exception 'Run 4082 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text, times int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> times then raise exception '4083: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4083, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- the day a booking was closed, freight or NVOCC; null while it is open
create function public._book_closed_on(p_booking uuid) returns date language sql stable security definer set search_path = 'public' as $f$
  select coalesce((select (s.closed_at at time zone 'Asia/Kolkata')::date from public.ff_shipments s where s.id = p_booking),
                  (select min((m.completed_at at time zone 'Asia/Kolkata')::date) from public.booking_milestones m where m.booking_id = p_booking and m.key = 'lc_close' and m.completed_at is not null)) $f$;

-- incentive of a booking, the same way as its sell and its buy
select pg_temp.swap('public._rks_rate_inr(uuid, integer, numeric, text)', $a$(select nullif(case p_which when 'sell' then a.sell_rate when 'buy' then a.buy_rate else coalesce(nullif(a.line_paid_rate, 0), a.buy_rate) end, 0) v) x$a$,
  $b$(select case when p_which = 'incentive' then coalesce(a.incentive_rate, 0) else nullif(case p_which when 'sell' then a.sell_rate when 'buy' then a.buy_rate else coalesce(nullif(a.line_paid_rate, 0), a.buy_rate) end, 0) end v) x$b$);

-- the local part of each line or vendor invoice of a freight booking; null where it cannot be told
create function public._ff_local_bills(p_t uuid) returns table (ff uuid, bill_id text, local_inr numeric) language sql stable security definer set search_path = 'public' as $f$
  select b.ff_shipment_id, b.bill_id,
         case when not b.known then null when c.tot > 0 and c.tot >= 0.8 * abs(b.net_inr) then round(b.net_inr * c.oth / c.tot, 2) when b.is_both then null when b.is_freight then 0 else b.net_inr end
    from public._rks_line_bills(p_t) b
    left join lateral (
      select sum(x.inr) tot, coalesce(sum(x.inr) filter (where x.cur = 'INR' or x.name ~* 'STORAGE|DETENTION|DEMURRAGE|GROUND ?RENT|DAMAGE|REPAIR'), 0) oth
        from (select d.inv_read from public.sales_purchase_docs d where d.ff_shipment_id = b.ff_shipment_id and d.removed_at is null and jsonb_typeof(d.inv_read -> 'charges') = 'array'
                 and (d.id::text = b.bill_id or d.zoho_bill_id = b.bill_id or public._purchase_tight(d.vendor_invoice_no) = public._purchase_tight(b.doc_no)) order by d.created_at limit 1) d
        cross join lateral (select (e ->> 'inr')::numeric inr, coalesce(nullif(e ->> 'cur', ''), 'INR') cur, coalesce(e ->> 'name', '') name from jsonb_array_elements(d.inv_read -> 'charges') e) x) c on true $f$;

-- the NVOCC figures per booking as they stood (3640): every sales invoice, agent SOA line and cost of it. _book_profit takes the local part from here.
insert into public._functions_before (migration, signature, body) values (4083, 'public._kl_nv_profit_all(uuid, uuid)', pg_get_functiondef('public._kl_nv_profit_all(uuid, uuid)'::regprocedure));
alter function public._kl_nv_profit_all(uuid, uuid) rename to _kl_nv_book_all;

-- one row per booking, open or closed. Nothing outside this file adds these up for an open booking.
create function public._book_profit(p_t uuid, p_booking uuid default null)
returns table (booking_id uuid, nv boolean, closed_on date, n int, usd numeric, sell_inr numeric, incentive_inr numeric, buy_inr numeric, freight_inr numeric, local_sales_inr numeric, local_cost_inr numeric, local_inr numeric,
               ancillary_inr numeric, profit_inr numeric, missing text[], local_missing text[], counts boolean)
language sql stable security definer set search_path = 'public' as $f$
  with f as materialized (
    select s.id, (s.closed_at at time zone 'Asia/Kolkata')::date cl, greatest(coalesce(nullif(substring(s.number_of_containers from '^\s*(\d+)'), '')::int, 0), (select count(*)::int from public.ff_containers k where k.ff_shipment_id = s.id)) n,
           public._kl_fx_near(p_t, 'USD', (s.closed_at at time zone 'Asia/Kolkata')::date) fx
      from public.ff_shipments s where s.tenant_id = p_t and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export') and (p_booking is null or s.id = p_booking)),
  fs as materialized (select d.ff_shipment_id id, sum(d.net_inr - d.freight_inr) v, bool_or(abs(d.net_inr - d.freight_inr) >= 1) some from public._rks_sales_docs(p_t) d where exists (select 1 from f where f.id = d.ff_shipment_id) group by 1),
  fb as materialized (select b.ff id, coalesce(sum(b.local_inr), 0) v, count(*) filter (where b.local_inr is null)::int open, bool_or(abs(b.local_inr) >= 1) some from public._ff_local_bills(p_t) b where exists (select 1 from f where f.id = b.ff) group by 1),
  nb as materialized (
    select b.id, q.cl, public._nv_box_count(b.id) n, public._kl_fx_near(p_t, 'USD', q.cl) fx, coalesce(q.cl, (now() at time zone 'Asia/Kolkata')::date) d
      from public.bookings b cross join lateral (select public._book_closed_on(b.id) cl) q
     where b.tenant_id = p_t and public.kl_tenant(p_t) and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and (p_booking is null or b.id = p_booking)),
  ns as (select c.booking_id id, sum(c.amount * public._kl_fx_near(p_t, coalesce(c.currency, 'INR'), nb.d)) v, bool_or(public._kl_fx_near(p_t, coalesce(c.currency, 'INR'), nb.d) is null) nofx
           from public.booking_charges c join nb on nb.id = c.booking_id where c.type = 'sell' and c.charge_name ~* '(ocean|sea) ?freight' and coalesce(c.amount, 0) <> 0 group by 1),
  nc as (select x.id, sum(x.v * public._kl_fx_near(p_t, x.cur, x.d)) v, bool_or(public._kl_fx_near(p_t, x.cur, x.d) is null) nofx from (
           select nb.id, nb.d, c.currency cur, c.boxes * c.rate v from public.kl_booking_slot_costs c join nb on nb.id = c.booking_id where coalesce(c.rate, 0) > 0
           union all select nb.id, nb.d, coalesce(c.currency, 'INR'), c.amount from public.booking_charges c join nb on nb.id = c.booking_id
             where c.type = 'buy' and coalesce(c.amount, 0) <> 0 and public._kl_cost_part(c.charge_name) = 'slot' and not exists (select 1 from public.kl_booking_slot_costs s where s.booking_id = nb.id and coalesce(s.rate, 0) > 0)) x group by 1),
  nl as materialized (
    select o.booking_id id, coalesce(sum((p ->> 'inr')::numeric) filter (where p ->> 'side' = 'income' and p ->> 'part' not in ('freight', 'agent_freight')), 0) s, coalesce(sum((p ->> 'inr')::numeric) filter (where p ->> 'side' = 'cost' and p ->> 'part' not in ('slot', 'rebate')), 0) c,
           (select coalesce(array_agg(m.v order by m.o), '{}') from unnest(o.missing) with ordinality m(v, o) where m.v not in ('Slot cost', 'Freight terms', 'Freight invoice', 'Freight the agent collected', 'Freight is on an invoice and in the agent SOA')) miss
      from public._kl_nv_book_all(p_t, p_booking) o left join lateral jsonb_array_elements(o.parts) p on true where o.booking_id is not null and exists (select 1 from nb where nb.id = o.booking_id) group by 1, o.missing),
  x as (
    select f.id, false nv, f.cl, f.n, f.fx, public._rks_rate_inr(f.id, f.n, f.fx, 'sell') sell, coalesce(public._rks_rate_inr(f.id, f.n, f.fx, 'incentive'), 0) inc, public._rks_rate_inr(f.id, f.n, f.fx, 'buy') buy, f.fx is null nofx,
           coalesce(fs.v, 0) ls, coalesce(fb.v, 0) lc, array_remove(array[case when not coalesce(fs.some, false) then 'Local sales invoice' end, case when coalesce(fb.open, 0) > 0 then 'Local part of ' || fb.open || ' line invoice' || case when fb.open > 1 then 's' else '' end
             when not coalesce(fb.some, false) then 'Line local invoice' end], null) lm
      from f left join fs on fs.id = f.id left join fb on fb.id = f.id
    union all
    select nb.id, true, nb.cl, nb.n, nb.fx, case when not ns.nofx then ns.v end, coalesce(r.incentive_rate, 0) * nb.n * nb.fx, case when not nc.nofx then nc.v end, coalesce(ns.nofx, false) or coalesce(nc.nofx, false) or nb.fx is null and r.incentive_rate > 0,
           coalesce(nl.s, 0), coalesce(nl.c, 0), coalesce(nl.miss, array['Local invoice'])
      from nb left join ns on ns.id = nb.id left join nc on nc.id = nb.id left join nl on nl.id = nb.id left join public.booking_rate_parts r on r.booking_id = nb.id),
  y as (select x.*, x.sell - x.inc - x.buy fr, case when cardinality(x.lm) = 0 then x.ls - x.lc end lo, coalesce((select r.ancillary * public._kl_fx_near(p_t, r.ancillary_cur, x.cl) from public.booking_rate_parts r where coalesce(r.ff_shipment_id, r.booking_id) = x.id and r.ancillary <> 0), 0) an,
               array_remove(array[case when x.nofx then 'Exchange rate' end, case when x.sell is null and not x.nofx then 'Sell' end, case when x.buy is null and not x.nofx then 'Buy' end], null) ms from x)
  select y.id, y.nv, y.cl, y.n, y.fx, round(y.sell, 2), round(y.inc, 2), round(y.buy, 2), round(y.fr, 2), round(y.ls, 2), round(y.lc, 2), round(y.lo, 2), round(y.an, 2), round(y.fr + coalesce(y.lo, 0) + y.an, 2), y.ms, y.lm, y.cl is not null and y.fr is not null
    from y $f$;

-- freight bookings: the invoices beside the one profit. missing is empty only when the booking is closed and its rates are in
insert into public._functions_before (migration, signature, body) values (4083, 'public._rks_profit(uuid)', pg_get_functiondef('public._rks_profit(uuid)'::regprocedure));
create or replace function public._rks_profit(p_tenant uuid)
returns table (booking_id uuid, ref text, terms text, containers integer, sales_inr numeric, proforma_inr numeric, freight_sales_inr numeric, cost_inr numeric, freight_margin_inr numeric, profit_inr numeric, missing text[], complete boolean, line_freight_inr numeric, line_freight_should_inr numeric)
language sql stable security definer set search_path = 'public' as $f$
  with fx as (select (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = 'USD' order by r.rate_date desc limit 1) v),
  s as (select d.ff_shipment_id ff, sum(d.net_inr) net, sum(d.freight_inr) fr, coalesce(sum(d.net_inr) filter (where d.doc_kind = 'Proforma'), 0) pf from public._rks_sales_docs(p_tenant) d group by 1),
  c as (select b.ff_shipment_id ff, coalesce(sum(b.net_inr), 0) net, count(*) filter (where b.known) n, coalesce(sum(b.net_inr) filter (where b.is_freight and not b.is_both), 0) line_fr from public._rks_line_bills(p_tenant) b group by 1)
  select p.booking_id, f.ref, t.w, p.n, coalesce(s.net, 0), coalesce(s.pf, 0), coalesce(s.fr, 0), coalesce(c.net, 0), p.freight_inr, p.profit_inr,
         case when p.closed_on is null then array['Booking not closed'] else '{}'::text[] end || p.missing, p.counts, coalesce(c.line_fr, 0), round(case when t.w = 'Collect' then public._rks_rate_inr(p.booking_id, p.n, (select v from fx), 'line') end, 2)
    from public._book_profit(p_tenant) p join public.ff_shipments f on f.id = p.booking_id cross join lateral (select case when f.mbl_freight_terms ~* '^collect' then 'Collect' when f.mbl_freight_terms ~* '^prepaid' then 'Prepaid' end w) t
    left join s on s.ff = f.id left join c on c.ff = f.id
   where not p.nv and (s.ff is not null or c.n > 0 or p.closed_on is not null) $f$;

-- NVOCC bookings: a closed one with its rates in shows the parts its profit is made of; an open one shows its papers and no profit. Costs on no booking stay as they were
create function public._kl_nv_profit_all(p_tenant uuid, p_booking uuid default null)
returns table (booking_id uuid, booking_ref text, month date, income numeric, cost numeric, profit numeric, missing text[], containers integer, terms text, parts jsonb) language sql stable security definer set search_path = 'public' as $f$
  with o as materialized (select * from public._kl_nv_book_all(p_tenant, p_booking)),
  p as materialized (select * from public._book_profit(p_tenant, p_booking) q where q.nv),
  z as (
    select p.*, x.booking_ref ref, x.freight_terms ft, public._kl_nv_day(x) dd, o.income oi, o.cost oc, o.parts op, o.booking_id is not null has,
           case when p.counts then (select coalesce(jsonb_agg(l.j), '[]') from (
             select jsonb_build_object('side', v.s, 'part', v.p, 'label', v.l, 'inr', v.i) j from (values (1, 'income', 'freight', 'Ocean freight and incentive', p.sell_inr), (2, 'income', 'ancillary', 'Ancillary profit', p.ancillary_inr), (3, 'cost', 'slot', 'Slot cost', p.buy_inr), (4, 'cost', 'incentive', 'Incentive', p.incentive_inr)) v(o, s, p, l, i) where v.i <> 0
             union all select e from jsonb_array_elements(coalesce(o.parts, '[]')) e where p.local_inr is not null and e ->> 'part' not in ('freight', 'agent_freight', 'slot', 'rebate')) l) end np
      from p join public.bookings x on x.id = p.booking_id left join o on o.booking_id = p.booking_id)
  select z.booking_id, z.ref, date_trunc('month', coalesce(z.closed_on, z.dd))::date, case when z.counts then (select coalesce(sum((e ->> 'inr')::numeric), 0) from jsonb_array_elements(z.np) e where e ->> 'side' = 'income') else coalesce(z.oi, 0) end,
         case when z.counts then (select coalesce(sum((e ->> 'inr')::numeric), 0) from jsonb_array_elements(z.np) e where e ->> 'side' = 'cost') else coalesce(z.oc, 0) end, z.profit_inr,
         case when z.closed_on is null then array['Booking not closed'] else '{}'::text[] end || z.missing, z.n, public._freight_terms(z.ft), coalesce(z.np, z.op, '[]'::jsonb)
    from z where p_booking is not null or z.has or z.closed_on is not null
  union all select o.* from o where o.booking_id is null $f$;

-- the month of a closed booking is the month it was closed; an open one stays where it was, and is named as not counted
select pg_temp.swap('public._fin_bookings(uuid[])', $a$ti.d, s.pod_eta::date, coalesce(ti.d, s.pod_eta::date), date_trunc('month', coalesce(ti.d, s.pod_eta::date))::date,$a$,
  $b$ti.d, s.pod_eta::date, coalesce((s.closed_at at time zone 'Asia/Kolkata')::date, ti.d, s.pod_eta::date), date_trunc('month', coalesce((s.closed_at at time zone 'Asia/Kolkata')::date, ti.d, s.pod_eta::date))::date,$b$);
select pg_temp.swap('public._fin_bookings(uuid[])', $a$(x.eta at time zone 'Asia/Kolkata')::date, public._kl_nv_day(x), date_trunc('month', public._kl_nv_day(x))::date,$a$,
  $b$(x.eta at time zone 'Asia/Kolkata')::date, coalesce(public._book_closed_on(x.id), public._kl_nv_day(x)), date_trunc('month', coalesce(public._book_closed_on(x.id), public._kl_nv_day(x)))::date,$b$);
select pg_temp.swap('public.rks_customer_profit(uuid)', $a$return query select date_trunc('month', f.created_at)::date,$a$, $b$return query select date_trunc('month', f.closed_at at time zone 'Asia/Kolkata')::date,$b$);
select pg_temp.swap('public.profit_actual(date, date)', $a$select date_trunc('month', coalesce((select min(d.day) from public.invoices i join lateral (select i.invoice_date as day) d on true where i.ff_shipment_id = f.id and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')), f.created_at::date))::date d) m$a$,
  $b$select date_trunc('month', f.closed_at at time zone 'Asia/Kolkata')::date d) m$b$);
select pg_temp.swap('public.kl_home_money(date)', $a$' bookings have nothing missing'$a$, $b$' bookings are closed with their rates in'$b$);
select pg_temp.swap('public.kl_home_money(date)', $a$when q.part in ('slot', 'agent', 'port', 'repair', 'rebate') then q.part$a$, $b$when q.part in ('slot', 'incentive', 'agent', 'port', 'repair', 'rebate') then q.part$b$);
select pg_temp.swap('public.kl_home_money(date)', $a$(6, 'rebate', 'Rebate'), (7, 'other', 'Other costs')$a$, $b$(6, 'rebate', 'Rebate'), (6, 'incentive', 'Incentive'), (7, 'other', 'Other costs')$b$);
-- Finance: a closed booking has its profit whether or not an invoice is in, and its margin is on what that profit was earned from
select pg_temp.swap('public._fin_core_fin_booking_profit(text, date, date, uuid)', $a$jsonb_build_object('on', rp.sales_inr, 'open', 0)$a$, $b$jsonb_build_object('on', (select q.sell_inr - q.incentive_inr + case when q.local_inr is not null then q.local_sales_inr else 0 end + q.ancillary_inr from bp q where q.booking_id = b.booking_id), 'open', 0)$b$);
select pg_temp.swap('public._fin_core_fin_booking_profit(text, date, date, uuid)', $a$where public.feature_on(t, 'freight_profit')), -- 3361$a$, $b$where public.feature_on(t, 'freight_profit')), -- 3361
  bp as materialized (select q.* from unnest(v_t) t cross join lateral public._book_profit(t, p_booking) q where q.counts and not q.nv and public.feature_on(t, 'freight_profit')), -- 4083$b$);
select pg_temp.swap('public._fin_core_fin_booking_profit(text, date, date, uuid)', $a$array_to_string(rp.missing, ', ')) end, coalesce(a.has_act, false),$a$, $b$array_to_string(rp.missing, ', ')) end, coalesce(a.has_act, false) or coalesce(rp.complete, false) or coalesce(cardinality(np.missing) = 0, false),$b$);
-- Finance showed the estimate of every booking; what is closed is in the profit, so the estimate is now of the open ones alone
select pg_temp.swap('public._fin_core_fin_agent_profit(text, date, date)', 'public.fin_m_sum(r.est_gp)', 'coalesce(public.fin_m_sum(r.est_gp) filter (where public._book_closed_on(r.booking_id) is null), public.fin_m(0, 0, 0, 0))');
select pg_temp.swap('public._fin_core_fin_company_pnl(text, date, date)', 'public.fin_m_sum(r.est_gp)', 'coalesce(public.fin_m_sum(r.est_gp) filter (where public._book_closed_on(r.booking_id) is null), public.fin_m(0, 0, 0, 0))');
select pg_temp.swap('public._fin_core_fin_profit_by_month(text, date, date)', 'public.fin_m_sum(r.est_gp)', 'coalesce(public.fin_m_sum(r.est_gp) filter (where public._book_closed_on(r.booking_id) is null), public.fin_m(0, 0, 0, 0))');
-- the cards of 4070, for a page opened before the new website: closed bookings only, purchase = what was spent for that profit
select pg_temp.swap('public.profit_cards(date, date)', $a$where coalesce(f.profit_month, date_trunc('month', f.made)::date) between m0 and m1$a$, $b$where coalesce(f.profit_month, date_trunc('month', f.made)::date) between m0 and m1 and public._book_closed_on(f.booking_id) is not null$b$);
select pg_temp.swap('public.profit_cards(date, date)', $a$b.*, round(oc.sell, 2) sell, round(oc.buy, 2) buy,$a$, $b$b.*, bp.sell_inr - bp.incentive_inr sell, bp.buy_inr buy,$b$);
select pg_temp.swap('public.profit_cards(date, date)', $a$coalesce(fp.cost_inr, np.cost, 0) bills, case when fp.terms = 'Prepaid' then coalesce(fp.freight_sales_inr, 0) - coalesce(fp.freight_margin_inr, 0) else 0 end freight,$a$,
  $b$case when bp.counts then coalesce(fp.sales_inr, np.income, 0) - bp.profit_inr else coalesce(fp.cost_inr, np.cost, 0) end bills, 0::numeric freight,$b$);
select pg_temp.swap('public.profit_cards(date, date)', $a$from b join oc on oc.id = b.id left join fp$a$, $b$from b join public._book_profit(v_t) bp on bp.booking_id = b.id left join fp$b$);

-- One read for Home, Profit and the reports: a row per booking, invoices, receipts, expenses and tax rates since p_from. `p` is given only for closed bookings; what waits in an open one is under `w`, never under `p`
create function public.company_figures(p_from date) returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); m0 date := date_trunc('month', p_from)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_out jsonb;
begin
  if auth.uid() is null or v_t is null or not public._rks_pay_rules(v_t) or not coalesce(public.is_admin(), false) then raise exception 'These figures are for Admins.' using errcode = 'insufficient_privilege'; end if;
  if m0 is null or m0 < v_today - 1500 then raise exception 'Choose a period in the last four years.' using errcode = 'invalid_parameter_value'; end if;
  perform set_config('app.fin_part', '', true);
  with bp as materialized (select * from public._book_profit(v_t)),
  fb as materialized (select * from public._fin_bookings(array[v_t])),
  b as (
    select bp.*, fb.ref, fb.teu, fb.agent, fb.agent_id, fb.sailed, fb.eta, case when bp.nv then k.direction else s.booking_type end typ,
           coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request')), k.booking_date, fb.made) booked,
           coalesce(nullif(btrim(y.display_name), ''), fb.booking_customer) customer, coalesce(s.booking_party_id::text, k.booking_party_id) cid,
           coalesce(nullif(btrim(coalesce(s.port_of_loading, s.origin, k.pol)), ''), '') pol, coalesce(nullif(btrim(coalesce(s.destination, k.pod)), ''), '') pod, coalesce(nullif(btrim(coalesce(s.fpod, k.final_place_of_discharge)), ''), '') fpod,
           case when bp.nv then coalesce((select min(c.slot_partner) from public.kl_booking_slot_costs c where c.booking_id = k.id), nullif(btrim(k.shipping_line), '')) else nullif(btrim(s.line_name), '') end line
      from bp join fb on fb.booking_id = bp.booking_id left join public.ff_shipments s on s.id = bp.booking_id and not bp.nv left join public.bookings k on k.id = bp.booking_id and bp.nv
      left join public.parties y on y.id::text = coalesce(s.booking_party_id::text, k.booking_party_id)),
  -- an invoice kept in the ERP and in Zoho counts once; group companies are marked and left out of the figures, as in the Company report
  i as (
    select i.id::text id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), '—') no, i.doc_kind kind, coalesce(nullif(btrim(i.party_name), ''), 'No customer name') party, i.party_id::text pid, i.invoice_date d, g.s * coalesce(i.total_inr, i.grand_total, 0) inr,
           g.s * coalesce(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0), i.subtotal, 0) net, coalesce(i.ff_shipment_id, i.booking_id) bk, false z
      from public.invoices i cross join lateral (select case when i.doc_kind = 'Credit Note' then -1 else 1 end s) g
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note') and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and (coalesce(i.status, '') <> 'Draft' or not coalesce(i.made_in_erp, false) and public.kl_tenant(v_t)) and (i.doc_kind <> 'Credit Note' or i.locked_at is not null or not coalesce(i.made_in_erp, false)) and i.invoice_date >= m0
    union all
    select z.zoho_id, z.number, 'Tax Invoice', coalesce(nullif(btrim(z.party_name), ''), 'No customer name'), null, z.doc_date, z.total * coalesce(nullif(z.exchange_rate, 0), 1), z.sub_total * coalesce(nullif(z.exchange_rate, 0), 1), z.ff_shipment_id, true
      from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'invoice' and z.removed_at is null and z.status not in ('void', 'draft') and z.doc_date >= m0
       and not exists (select 1 from public.invoices i where i.tenant_id = v_t and i.deleted_at is null and (i.zoho_invoice_id = z.zoho_id or public._purchase_tight(coalesce(nullif(i.erp_ref, ''), i.invoice_no)) = public._purchase_tight(z.number)))),
  r as (select r.received_on d, r.id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), '—') no, i.id inv, coalesce(nullif(btrim(i.party_name), ''), 'No customer name') party, r.mode, coalesce(i.ff_shipment_id, i.booking_id) bk, r.amount * q.f inr, coalesce(r.tds_amount, 0) * q.f tds
          from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id cross join lateral (select case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(i.total_inr / nullif(i.grand_total, 0), 1) end f) q
         where i.tenant_id = v_t and r.voided_at is null and i.deleted_at is null and r.received_on >= m0),
  sal as materialized (select * from public._mis_salaries(v_t, m0)),
  off as materialized (
    select x.month m, x.name, public._office_cost(x) inr, 'office' k from public.office_expense_bills x where x.tenant_id = v_t and x.removed_at is null and x.month >= m0
    union all select date_trunc('month', r.last_renewed)::date, r.name, round(r.amount / (1 + case when r.gst_claimable then coalesce(r.gst_pct, 0) else 0 end / 100), 2), 'renewal' from public.office_expense_renewals r where r.tenant_id = v_t and r.removed_at is null and r.amount > 0 and r.last_renewed >= m0),
  ex as (
    select o.m, o.name, o.inr, o.k from off o where coalesce(o.inr, 0) <> 0 and o.m not in (select s.m from sal s where s.n <= 1)
    union all select s.m, 'Staff salaries', s.inr, 'salary' from sal s where s.n > 1
    union all select s.m, 'Office and staff together', s.inr + (select sum(o.inr) from off o where o.m = s.m), 'both' from sal s where s.n <= 1 and exists (select 1 from off o where o.m = s.m and o.inr <> 0)),
  ms as (select to_char(x, 'YYYY-MM') m from generate_series(m0, date_trunc('month', v_today)::date, interval '1 month') x)
  select jsonb_build_object('from', m0, 'today', v_today, 'usd', (select f.rate_inr from public.fx_rates f where f.tenant_id = v_t and f.currency = 'USD' order by f.rate_date desc limit 1),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.booking_id, 'ref', b.ref, 'nv', b.nv, 'type', b.typ, 'customer', b.customer, 'cid', b.cid, 'pol', b.pol, 'pod', b.pod, 'fpod', b.fpod, 'line', b.line, 'agent', nullif(b.agent, 'No agent'), 'aid', b.agent_id, 'n', b.n, 'teu', coalesce(b.teu, 0),
         'booked', b.booked, 'sailed', b.sailed, 'eta', b.eta, 'closed', b.closed_on, 'fx', b.usd, 'missing', to_jsonb(b.missing), 'lmiss', to_jsonb(b.local_missing))
         || jsonb_build_object(case when b.closed_on is null then 'w' else 'p' end, case when b.freight_inr is null then null else jsonb_build_object('sell', b.sell_inr - b.incentive_inr, 'inc', b.incentive_inr, 'buy', b.buy_inr, 'freight', b.freight_inr, 'ls', case when b.local_inr is not null then b.local_sales_inr end,
              'lc', case when b.local_inr is not null then b.local_cost_inr end, 'local', b.local_inr, 'anc', b.ancillary_inr) end) order by b.ref desc) from b where b.closed_on is null or b.closed_on >= m0 or b.booked >= m0), '[]'::jsonb),
    'loose', coalesce((select jsonb_agg(jsonb_build_object('name', o.booking_ref, 'm', to_char(o.month, 'YYYY-MM'), 'inr', o.profit, 'open', cardinality(o.missing) > 0) order by o.month desc, o.booking_ref) from public._kl_nv_book_all(v_t, null) o where public.kl_tenant(v_t) and o.booking_id is null and o.month >= m0), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'no', i.no, 'kind', i.kind, 'party', i.party, 'pid', i.pid, 'd', i.d, 'inr', round(i.inr, 2), 'net', round(i.net, 2), 'bk', i.bk, 'z', i.z, 'sis', public._rks_sister(i.party)) order by i.d desc, i.no desc) from i), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'd', r.d, 'no', r.no, 'inv', r.inv, 'party', r.party, 'mode', r.mode, 'bk', r.bk, 'inr', round(r.inr, 2), 'tds', round(r.tds, 2), 'sis', public._rks_sister(r.party)) order by r.d desc, r.no desc) from r), '[]'::jsonb),
    'outstanding', (select jsonb_build_object('n', count(*), 'inr', coalesce(round(sum(o.inr)), 0)) from public._rks_owed(v_t) o where o.part <> 'group'),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(ex.m, 'YYYY-MM'), 'name', ex.name, 'inr', round(ex.inr, 2), 'k', ex.k) order by ex.m desc, ex.k = 'salary' desc, ex.inr desc) from ex), '[]'::jsonb),
    'no_office', coalesce((select jsonb_agg(ms.m order by ms.m) from ms where not exists (select 1 from off o where to_char(o.m, 'YYYY-MM') = ms.m and o.inr <> 0)), '[]'::jsonb),
    'no_salary', coalesce((select jsonb_agg(ms.m order by ms.m) from ms where not exists (select 1 from sal s where to_char(s.m, 'YYYY-MM') = ms.m)), '[]'::jsonb),
    'one_paid', coalesce((select jsonb_agg(to_char(s.m, 'YYYY-MM') order by s.m) from sal s where s.n <= 1 and not exists (select 1 from off o where o.m = s.m and o.inr <> 0)), '[]'::jsonb),
    'tax', coalesce((select jsonb_object_agg(q.fy, jsonb_build_object('rate', q.rate, 'by', q.set_by_name, 'at', q.set_at)) from (select distinct on (t.fy) t.* from public.profit_tax_rates t where t.tenant_id = v_t order by t.fy, t.set_at desc) q), '{}'::jsonb))
  into v_out;
  return v_out;
end $f$;
-- the parts of one booking's profit, for its own page
create function public.booking_profit_parts(p_booking uuid) returns table (closed_on date, freight_inr numeric, local_sales_inr numeric, local_cost_inr numeric, local_inr numeric, ancillary_inr numeric, profit_inr numeric, missing text[], local_missing text[], counts boolean)
language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not public._rks_pay_rules(v_t) or not coalesce(public.is_admin(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  return query select b.closed_on, b.freight_inr, b.local_sales_inr, b.local_cost_inr, b.local_inr, b.ancillary_inr, case when b.counts then b.profit_inr end, b.missing, b.local_missing, b.counts from public._book_profit(v_t, p_booking) b where b.booking_id = p_booking;
end $f$;

revoke all on function public._book_closed_on(uuid), public._ff_local_bills(uuid), public._book_profit(uuid, uuid), public._kl_nv_profit_all(uuid, uuid), public._kl_nv_book_all(uuid, uuid), public.company_figures(date), public.booking_profit_parts(uuid) from public, anon, authenticated;
grant execute on function public.company_figures(date), public.booking_profit_parts(uuid) to authenticated;
insert into public._functions_before (migration, signature, body) values (4083, '(done)', 'select 1');
notify pgrst, 'reload schema';
