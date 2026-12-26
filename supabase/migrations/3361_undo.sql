-- Undo of 3361_finance_on_the_same_figures.sql
CREATE OR REPLACE FUNCTION public.profit_by_shipment()
 RETURNS TABLE(ff_shipment_id uuid, ref text, customer text, sell_usd numeric, sell_inr_total numeric, sell_usd_no_rate integer, cost_usd numeric, cost_inr_total numeric, cost_usd_no_rate integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with sell as (
    select i.ff_shipment_id as fid,
      sum(case when l.currency = 'USD' then s.sgn * l.qty * l.rate else 0 end) as usd,
      sum(case when l.currency = 'INR' then s.sgn * l.qty * l.rate
               when l.ex_rate > 1 then s.sgn * l.qty * l.rate * l.ex_rate else 0 end) as inr,
      count(*) filter (where l.currency <> 'INR' and l.ex_rate <= 1)::int as nr
    from public.invoices i
    join public.invoice_lines l on l.invoice_id = i.id
    cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) s
    where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null and i.ff_shipment_id is not null
      and coalesce(i.status, '') not in ('Cancelled', 'Void') and s.sgn <> 0
    group by i.ff_shipment_id),
  cost as (
    select b.ff_shipment_id as fid,
      sum(case when b.currency = 'USD' then b.amount else 0 end) as usd,
      sum(case when b.currency = 'INR' then b.amount else b.amount_inr end) as inr,
      0 as nr
    from public.vendor_bills b
    where b.tenant_id = public.auth_tenant_id() and b.status <> 'Rejected'
    group by b.ff_shipment_id)
  select f.id, f.ref, f.customer_name,
         coalesce(s.usd, 0), coalesce(s.inr, 0), coalesce(s.nr, 0),
         coalesce(c.usd, 0), coalesce(c.inr, 0), coalesce(c.nr, 0)
  from public.ff_shipments f
  left join sell s on s.fid = f.id left join cost c on c.fid = f.id
  where public.acc_gate('rep.gp.view', public.auth_role() = 'admin') and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test
    and (s.fid is not null or c.fid is not null)
  order by f.ref;
$function$
;

CREATE OR REPLACE FUNCTION public.monthly_pack(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_next date := (date_trunc('month', p_month) + interval '1 month')::date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
        v_book jsonb; v_rec jsonb; v_pay jsonb; v_prof jsonb; v_soa jsonb;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or not public.acc_gate('rep.gp.view', public.auth_role() = 'admin') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(jsonb_object_agg(t, n), '{}'::jsonb) into v_book from (select coalesce(booking_type, 'Other') t, count(*) n from public.ff_shipments
     where tenant_id = v_t and deleted_at is null and not is_test and created_at >= v_m and created_at < v_next group by 1) x;
  select jsonb_build_object('open_invoices', count(*), 'outstanding_inr', coalesce(sum(public._invoice_balance(id)), 0),
         'overdue_inr', coalesce(sum(public._invoice_balance(id)) filter (where due_date < v_today), 0), 'foreign_currency_open', count(*) filter (where coalesce(currency, 'INR') <> 'INR'))
    into v_rec from public.invoices where tenant_id = v_t and deleted_at is null and type = 'AR' and doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid')
      and invoice_date < v_next and public._invoice_balance(id) > 0.005 and coalesce(currency, 'INR') = 'INR';
  select jsonb_build_object('open_bills', count(*), 'outstanding_inr', coalesce(sum(case when currency = 'INR' then amount else amount_inr end - coalesce(paid_inr, 0)), 0))
    into v_pay from public.vendor_bills where tenant_id = v_t and status not in ('Rejected', 'Paid') and bill_date < v_next and paid_at is null;
  select jsonb_build_object('bookings', count(*), 'sell_inr', coalesce(sum(sell_inr), 0), 'cost_zoho_inr', coalesce(sum(cost_zoho_inr), 0), 'cost_pending_inr', coalesce(sum(cost_pending_inr), 0),
         'actual_profit_inr', coalesce(sum(sell_inr - cost_zoho_inr), 0), 'if_all_bills_inr', coalesce(sum(sell_inr - cost_zoho_inr - cost_pending_inr), 0), 'no_rate', coalesce(sum(no_rate), 0))
    into v_prof from public.profit_actual(v_m, v_m);
  select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) into v_soa from (select status, count(*) n from public.soa_months where tenant_id = v_t and month = v_m group by 1) x;
  return jsonb_build_object('month', v_m, 'bookings', v_book, 'receivables', v_rec, 'payables', v_pay, 'profit', v_prof, 'soa', v_soa);
end $function$
;

CREATE OR REPLACE FUNCTION public.fin_rate(p_tenant uuid, p_currency text, p_day date)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when coalesce(p_currency, 'INR') = 'INR' then 1::numeric
              else (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_date = p_day and r.rate_inr > 0) end
$function$
;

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
  -- 1960: Zoho bills matched to the booking (Order Number) or linked by a person; the ERP's own bills are already in "bills"
  zbills as (
    select z.ff_shipment_id as bid, z.tenant_id, 'cost'::text as kind, md5(z.tenant_id::text || ':zoho_bill:' || z.zoho_id)::uuid as doc_id,
           coalesce(nullif(z.number, ''), z.zoho_id) as doc_no, null::uuid as party_id, coalesce(nullif(trim(z.party_name), ''), 'Unknown') as party, z.doc_date as day,
           coalesce(nullif(z.currency, ''), 'INR') as currency, coalesce(z.sub_total, z.total) as amount, null::numeric as qty, 'Zoho bill'::text as detail
      from public.zoho_books_docs z
     where z.tenant_id = any(p_tenants) and z.kind = 'bill' and z.ff_shipment_id in (select b.booking_id from b)
       and z.removed_at is null and z.match_state in ('auto', 'picked') and coalesce(z.match_on, '') <> 'ERP'
       and z.status not in ('void', 'draft')),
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
        ('est_incentive', q.n * coalesce(r.incentive_rate, 0)) /*2270*/,
        ('est_paid', q.n * coalesce(r.line_paid_rate, r.buy_rate + r.rebate_rate)),
        ('est_rebate', case when b.prepaid or r.rebate_direction = 'to' then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end),
        ('est_rebate_to', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)
     where q.n > 0 and (k.kind <> 'est_rebate_to' or r.rebate_direction = 'to')),
  allx as (select * from docs union all select * from bills union all select * from zbills union all select * from est)
  select x.bid, x.tenant_id, x.kind, x.doc_id, x.doc_no, x.party_id, x.party, x.day, x.currency, x.amount, x.qty,
         case when x.currency = 'INR' then x.amount else x.amount * rc.r end as inr,
         case when x.currency = 'USD' then x.amount when ru.r is not null then (case when x.currency = 'INR' then x.amount else x.amount * rc.r end) / ru.r end as usd,
         x.detail
    from allx x
    cross join lateral (select case when x.kind like 'est\_%' then public.fin_rate_est(x.tenant_id, x.currency, x.day) else public.fin_rate(x.tenant_id, x.currency, x.day) end as r) rc
    cross join lateral (select case when x.kind like 'est\_%' then public.fin_rate_est(x.tenant_id, 'USD', x.day) else public.fin_rate(x.tenant_id, 'USD', x.day) end as r) ru
$function$
;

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
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_incentive'), sum(l.usd) filter (where l.kind = 'est_incentive'), sum(l.amount) filter (where l.kind = 'est_incentive' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_incentive' and (l.inr is null or l.usd is null))) as ei /*2270*/,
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
         coalesce(a.es, public.fin_m(0, 0, 0, 0)), public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0))) /*2270 cost*/, coalesce(a.er, public.fin_m(0, 0, 0, 0)),
         public.fin_m_sub(coalesce(a.es, public.fin_m(0, 0, 0, 0)), public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0)))) /*2270 gp*/,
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
end $function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_open_payables(p_company text, p_day date)
 RETURNS TABLE(bill_id uuid, booking_id uuid, ref text, company text, vendor text, bill_no text, bill_date date, due_date date, currency text, amount numeric, balance numeric, balance_money jsonb, matched boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select v.id, v.ff_shipment_id, s.ref, public.fin_kind(v.tenant_id), coalesce(nullif(trim(v.vendor_name), ''), 'Unknown'), v.bill_no, v.bill_date, v.due_date,
         coalesce(v.currency, 'INR'), v.amount, x.bal,
         public.fin_m(x.bal * rc.r, case when v.currency = 'USD' then x.bal when ru.r is not null then x.bal * rc.r / ru.r end,
                      case when v.currency = 'USD' then x.bal else 0 end, case when rc.r is null or (coalesce(v.currency, 'INR') <> 'USD' and ru.r is null) then 1 else 0 end),
         public.fin_bill_matched(v.id)
    from public.vendor_bills v
    left join public.ff_shipments s on s.id = v.ff_shipment_id
    cross join lateral (select case when v.paid_at is not null and (v.paid_at at time zone 'Asia/Kolkata')::date <= p_day then 0
                                    else round(v.amount * greatest(1 - coalesce(v.paid_inr, 0) / nullif(v.amount_inr, 0), 0), 2) end as bal) x
    cross join lateral (select public.fin_rate(v.tenant_id, coalesce(v.currency, 'INR'), v.bill_date) as r) rc
    cross join lateral (select public.fin_rate(v.tenant_id, 'USD', v.bill_date) as r) ru
   where v.tenant_id = any(v_t) and coalesce(v.status, '') not in ('Rejected', 'Paid') and v.bill_date <= p_day
     and (s.id is null or not coalesce(s.is_test, false))
     and coalesce(x.bal, v.amount) > 0.005
   order by v.due_date nulls last, v.bill_date;
end $function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_owner_figures(p_company text, p_today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_t uuid[] := public.fin_tenants(p_company);
  m0 date := date_trunc('month', p_today)::date;
  m1 date := (date_trunc('month', p_today) - interval '1 month')::date;
  d1 date := (p_today - interval '1 month')::date;
  eolm date := (date_trunc('month', p_today) - interval '1 day')::date;
  gp0 jsonb; gp1 jsonb; teu0 numeric; teu1 numeric; od0 jsonb; od1 jsonb; pay0 jsonb; pay1 jsonb;
begin
  select public.fin_m_sum(r.gp) filter (where r.profit_month = m0), public.fin_m_sum(r.gp) filter (where r.profit_month = m1),
         coalesce(sum(r.teu) filter (where r.profit_month = m0), 0), coalesce(sum(r.teu) filter (where r.profit_month = m1), 0)
    into gp0, gp1, teu0, teu1
    from public._fin_core_fin_booking_profit(p_company, m1, m0) r;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date < p_today) into od0 from public._fin_core_fin_open_receivables(p_company, p_today) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date < eolm) into od1 from public._fin_core_fin_open_receivables(p_company, eolm) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date between p_today and p_today + 6) into pay0 from public._fin_core_fin_open_payables(p_company, p_today) o;
  select public.fin_m_sum(o.balance_money) filter (where o.due_date between d1 and d1 + 6) into pay1 from public._fin_core_fin_open_payables(p_company, d1) o;
  return jsonb_build_object(
    'month', m0, 'last_month', m1, 'companies', cardinality(v_t),
    'gp', jsonb_build_object('now', coalesce(gp0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(gp1, public.fin_m(0, 0, 0, 0))),
    'teu', jsonb_build_object('now', teu0, 'before', teu1),
    'gp_per_teu', jsonb_build_object('now', public.fin_m_div(coalesce(gp0, public.fin_m(0, 0, 0, 0)), teu0), 'before', public.fin_m_div(coalesce(gp1, public.fin_m(0, 0, 0, 0)), teu1)),
    'overdue', jsonb_build_object('now', coalesce(od0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(od1, public.fin_m(0, 0, 0, 0))),
    'payables_due_week', jsonb_build_object('now', coalesce(pay0, public.fin_m(0, 0, 0, 0)), 'before', coalesce(pay1, public.fin_m(0, 0, 0, 0))),
    'net_profit', null);
end $function$
;

CREATE OR REPLACE FUNCTION public.fin_m_scale(a jsonb, k numeric)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) * k, coalesce((a->>'usd')::numeric, 0) * k, coalesce((a->>'usd_part')::numeric, 0) * k, coalesce((a->>'no_rate')::bigint, 0))
$function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_customer_profit(p_company text, p_from date, p_to date)
 RETURNS TABLE(customer text, customer_id uuid, bookings integer, teu numeric, revenue jsonb, gp jsonb, margin_pct numeric, overdue jsonb, booking_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (
    select x.party, (array_agg(x.party_id) filter (where x.party_id is not null))[1] as party_id, count(distinct x.booking_id)::int as n,
           round(sum(x.teu), 2) as teu, public.fin_m_sum(x.revenue) as rev, public.fin_m_sum(x.gp) as gp, array_agg(distinct x.booking_id) as ids
      from public._fin_party_split(p_company, p_from, p_to) x group by x.party),
  od as (
    select o.party, public.fin_m_sum(o.balance_money) as m
      from public._fin_core_fin_open_receivables(p_company, least(coalesce(p_to, current_date), current_date)) o
     where o.due_date < least(coalesce(p_to, current_date), current_date)
     group by o.party)
  select s.party, s.party_id, s.n, s.teu, s.rev, s.gp,
         case when public.fin_inr(s.rev) <> 0 then round(public.fin_inr(s.gp) / public.fin_inr(s.rev) * 100, 1) end,
         coalesce(od.m, public.fin_m(0, 0, 0, 0)), s.ids
    from s left join od on od.party = s.party
   order by public.fin_inr(s.gp) desc, s.party
$function$
;

CREATE OR REPLACE FUNCTION public.fin_customer_profit(p_company text, p_from date, p_to date)
 RETURNS TABLE(customer text, customer_id uuid, bookings integer, teu numeric, revenue jsonb, gp jsonb, margin_pct numeric, overdue jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.customer_profit.view}'::text[]);
  return query select * from public._fin_core_fin_customer_profit(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_staff_ar(p_mode text, p_from date, p_to date)
 RETURNS TABLE(src text, doc_id text, number text, doc_kind text, party text, doc_date date, due_date date, currency text, sub_total numeric, tax_total numeric, total numeric, total_inr numeric, received numeric, tds numeric, balance numeric, balance_inr numeric, status text, booking_ref text, ff_shipment_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_zb boolean;
begin
  if p_mode not in ('period', 'open') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  perform public.fin_gate(case p_mode when 'period' then array['fin.sales_register.view'] else array['fin.receivables.view'] end);
  if v_t is null or not public._rks_pay_rules(v_t) then raise exception 'This Finance list is for RKS and Kinetic.' using errcode = 'insufficient_privilege'; end if;
  v_zb := coalesce(public.zoho_books_can_view(), false);
  return query
  with erp as (
    select i.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no) as ref, i.doc_kind, i.party_name, i.invoice_date, i.due_date, i.currency,
           i.subtotal, i.tax_total, i.ff_shipment_id, i.status, i.zoho_status,
           coalesce(i.grand_total, i.total_inr, 0) as gt,
           case when coalesce(i.grand_total, 0) <> 0 and i.total_inr is not null then i.total_inr / i.grand_total
                else coalesce(nullif(i.fx_rate_used, 0), nullif(i.fx_rate, 0), 1) end as to_inr
      from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
       and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and i.cancelled_at is null
       and case when p_mode = 'period' then i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note') and i.invoice_date between p_from and p_to
                else i.doc_kind = 'Tax Invoice' end),
  rc as (
    select x.invoice_id, coalesce(sum(x.amount), 0) as cash, coalesce(sum(x.tds_amount), 0) as tds, coalesce(sum(x.round_off), 0) as ro
      from public.invoice_receipts x
     where x.tenant_id = v_t and x.voided_at is null and x.invoice_id in (select id from erp)
     group by x.invoice_id),
  e as (
    select erp.*, case when erp.doc_kind = 'Credit Note' then -abs(erp.gt) when erp.doc_kind = 'Tax Invoice' then erp.gt + public._note_adjust(erp.id) else erp.gt end as tot,
           coalesce(rc.cash, 0) as cash, coalesce(rc.tds, 0) as tdsv, coalesce(rc.ro, 0) as ro,
           (coalesce(erp.status, '') = 'Paid' or coalesce(erp.zoho_status, '') = 'Paid') as paid_flag
      from erp left join rc on rc.invoice_id = erp.id),
  e2 as (
    select e.*, case when e.doc_kind <> 'Tax Invoice' or e.paid_flag then 0 else greatest(round(e.tot - e.cash - e.tdsv - e.ro, 2), 0) end as bal from e),
  z as (
    select d.* from public.zoho_books_docs d
     where d.tenant_id = v_t and d.kind = 'invoice' and d.removed_at is null and d.status not in ('void', 'draft')
       and not exists (select 1 from public.invoices i where i.tenant_id = v_t and i.deleted_at is null and (i.zoho_invoice_id = d.zoho_id
                         or (i.type = 'AR' and i.locked_at is not null and coalesce(i.status, '') not in ('Cancelled', 'Void') and trim(d.number) <> '' and upper(trim(d.number)) = upper(trim(coalesce(nullif(i.erp_ref, ''), i.invoice_no))))))
       and case when p_mode = 'period' then d.doc_date between p_from and p_to else d.balance > 0.005 end)
  select 'erp'::text, e2.id::text, e2.ref::text, e2.doc_kind::text, coalesce(e2.party_name, '')::text, e2.invoice_date, e2.due_date, coalesce(e2.currency, 'INR')::text,
         e2.subtotal, e2.tax_total, round(e2.tot, 2), round(e2.tot * e2.to_inr, 2),
         e2.cash, e2.tdsv, e2.bal, round(e2.bal * e2.to_inr, 2),
         (case when e2.doc_kind <> 'Tax Invoice' then e2.doc_kind
               when e2.bal <= 0.005 then 'Paid'
               when e2.cash + e2.tdsv > 0.005 then 'Part paid'
               when coalesce(e2.due_date, e2.invoice_date) < v_today then 'Overdue'
               else 'Pending' end)::text,
         s.ref::text, e2.ff_shipment_id
    from e2 left join public.ff_shipments s on s.id = e2.ff_shipment_id and s.tenant_id = v_t
   where p_mode = 'period' or e2.bal > 0.005
  union all
  select 'zoho'::text, z.zoho_id, z.number, 'Zoho invoice'::text, z.party_name, z.doc_date, z.due_date, z.currency,
         z.sub_total, z.tax_total, z.total, round(z.total * coalesce(nullif(z.exchange_rate, 0), 1), 2),
         null::numeric, null::numeric, z.balance, round(z.balance * coalesce(nullif(z.exchange_rate, 0), 1), 2),
         public._fin_staff_zoho_status(z.status, z.balance, z.total, z.due_date),
         case when v_zb and public._zoho_books_counts(z) then s.ref end::text,
         case when v_zb and public._zoho_books_counts(z) then z.ff_shipment_id end
    from z left join public.ff_shipments s on s.id = z.ff_shipment_id and s.tenant_id = v_t
   order by 6 desc nulls last, 3 desc;
end $function$
;

CREATE OR REPLACE FUNCTION public.fin_line_freight(p_from date, p_to date, p_booking uuid DEFAULT NULL::uuid)
 RETURNS TABLE(booking_id uuid, ref text, profit_month date, agent text, prepaid boolean, containers integer, fx numeric, sell_usd numeric, buy_usd numeric, paid_usd numeric, rebate_in_usd numeric, rebate_out_usd numeric, incentive_usd numeric, est_profit_usd numeric, expected_freight_usd numeric, line_freight_usd numeric, line_freight_inr numeric, locals_inr numeric, freight_diff_usd numeric, actual_buy_usd numeric, actual_profit_usd numeric, bills integer, bills_unread integer, lines_guessed integer, unconverted boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare v_t uuid := public._line_freight_admin(); v_inc boolean;
begin
  v_inc := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ff_agent_rates' and column_name = 'incentive_rate');
  return query
  with b as (
    select x.* from public._fin_bookings(array[v_t]) x
     where (p_booking is not null and x.booking_id = p_booking)
        or (p_booking is null and (p_from is null or coalesce(x.profit_month, date_trunc('month', x.made)::date) >= date_trunc('month', p_from)::date)
                              and (p_to is null or coalesce(x.profit_month, date_trunc('month', x.made)::date) <= date_trunc('month', p_to)::date))),
  fxr as (select b.booking_id, (select u.rate from public.usd_rate_on(public.booking_request_date(b.booking_id)) u) as rate from b),
  rt as (
    select r.ff_shipment_id as bid,
           sum(q.n * r.sell_rate * c.k) as sell, sum(q.n * r.buy_rate * c.k) as buy,
           sum(q.n * coalesce(r.line_paid_rate, case when r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end) * c.k) as paid,
           sum(case when r.rebate_direction = 'to' then 0 else q.n * greatest(r.rebate_rate, 0) * c.k end) as reb_in,
           sum(case when r.rebate_direction = 'to' then q.n * greatest(r.rebate_rate, 0) * c.k else 0 end) as reb_out,
           sum(q.n * (case when v_inc then coalesce((to_jsonb(r)->>'incentive_rate')::numeric, 0) else 0 end) * c.k) as inc,
           bool_or(r.currency = 'INR' and c.k is null) as unconv
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      join fxr on fxr.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
      cross join lateral (select case when r.currency = 'USD' then 1::numeric when fxr.rate > 0 then 1 / fxr.rate end as k) c
     group by r.ff_shipment_id),
  lr as (select x.* from public._line_freight_rows(v_t) x where x.booking_id in (select b.booking_id from b)),
  -- a bill counts as not read when no line got its currency from the bill itself or its line text, and its PDF was not read
  lb as (select lr.booking_id as bid, lr.zoho_id, bool_and(lr.pdf <> 'read' and coalesce(lr.how, 'none') not in ('note', 'bill')) as unread
           from lr group by lr.booking_id, lr.zoho_id),
  ln as (
    select lr.booking_id as bid,
           sum(lr.usd) filter (where lr.kind = 'freight') as fr_usd, sum(lr.amount_inr) filter (where lr.kind = 'freight') as fr_inr,
           sum(lr.amount_inr) filter (where lr.kind = 'local') as loc_inr,
           count(distinct lr.zoho_id)::int as bills,
           (select count(*)::int from lb where lb.bid = lr.booking_id and lb.unread) as unread,
           count(*) filter (where lr.how = 'name' and not lr.manual)::int as guessed
      from lr group by lr.booking_id)
  select b.booking_id, b.ref, coalesce(b.profit_month, date_trunc('month', b.made)::date), b.agent, b.prepaid, b.containers, fxr.rate,
         round(rt.sell, 2), round(rt.buy, 2), case when b.prepaid then null else round(rt.paid, 2) end,
         case when b.prepaid then 0 else round(coalesce(rt.reb_in, 0), 2) end, case when b.prepaid then 0 else round(coalesce(rt.reb_out, 0), 2) end,
         round(coalesce(rt.inc, 0), 2),
         round(coalesce(rt.sell, 0) - coalesce(rt.buy, 0) - coalesce(rt.inc, 0), 2),
         round(case when b.prepaid then rt.buy else coalesce(rt.paid, rt.buy) end, 2),
         round(ln.fr_usd, 2), round(ln.fr_inr, 2), round(ln.loc_inr, 2),
         case when coalesce(ln.fr_usd, 0) > 0 then round(ln.fr_usd - case when b.prepaid then coalesce(rt.buy, 0) else coalesce(rt.paid, rt.buy, 0) end, 2) end,
         case when coalesce(ln.fr_usd, 0) > 0 then round(ln.fr_usd - case when b.prepaid then 0 else coalesce(rt.reb_in, 0) - coalesce(rt.reb_out, 0) end, 2) end,
         case when coalesce(ln.fr_usd, 0) > 0 then round(coalesce(rt.sell, 0) - (ln.fr_usd - case when b.prepaid then 0 else coalesce(rt.reb_in, 0) - coalesce(rt.reb_out, 0) end) - coalesce(rt.inc, 0), 2) end,
         coalesce(ln.bills, 0), coalesce(ln.unread, 0), coalesce(ln.guessed, 0), coalesce(rt.unconv, false)
    from b
    join fxr on fxr.booking_id = b.booking_id
    left join rt on rt.bid = b.booking_id
    left join ln on ln.bid = b.booking_id
   where p_booking is not null or rt.bid is not null or ln.bid is not null
   order by coalesce(b.profit_month, date_trunc('month', b.made)::date) desc, b.ref;
end $function$
;

CREATE OR REPLACE FUNCTION public.fin_m_add(a jsonb, b jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) + coalesce((b->>'inr')::numeric, 0), coalesce((a->>'usd')::numeric, 0) + coalesce((b->>'usd')::numeric, 0),
                      coalesce((a->>'usd_part')::numeric, 0) + coalesce((b->>'usd_part')::numeric, 0), coalesce((a->>'no_rate')::bigint, 0) + coalesce((b->>'no_rate')::bigint, 0))
$function$
;

CREATE OR REPLACE FUNCTION public.fin_m_div(a jsonb, d numeric)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case when coalesce(d, 0) = 0 then null else
    public.fin_m(coalesce((a->>'inr')::numeric, 0) / d, coalesce((a->>'usd')::numeric, 0) / d, coalesce((a->>'usd_part')::numeric, 0) / d, coalesce((a->>'no_rate')::bigint, 0)) end
$function$
;

CREATE OR REPLACE FUNCTION public.fin_agent_profit(p_company text, p_from date, p_to date)
 RETURNS TABLE(agent_id text, agent text, bookings integer, teu numeric, gp jsonb, est_gp jsonb, rebate jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.agents.view}'::text[]);
  return query select * from public._fin_core_fin_agent_profit(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_agent_scorecard(p_company text, p_from date, p_to date)
 RETURNS TABLE(agent_id text, agent text, bookings integer, teu numeric, gp jsonb, rebate jsonb, soa_open jsonb, days_to_settle numeric, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.agent_scorecard.view}'::text[]);
  return query select * from public._fin_core_fin_agent_scorecard(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_gp_per_teu(p_company text, p_from date, p_to date, p_by text)
 RETURNS TABLE(key text, teu numeric, gp jsonb, gp_per_teu jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.gp_per_teu.view}'::text[]);
  return query select * from public._fin_core_fin_gp_per_teu(p_company, p_from, p_to, p_by);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_leakage(p_company text, p_from date, p_to date)
 RETURNS TABLE(booking_id uuid, ref text, customer text, kind text, detail text, amount jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.leakage.view}'::text[]);
  return query select * from public._fin_core_fin_leakage(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_owner_figures(p_company text, p_today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.home.view}'::text[]);
  return public._fin_core_fin_owner_figures(p_company, p_today);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_profit_by_month(p_company text, p_from date, p_to date)
 RETURNS TABLE(month date, bookings integer, teu numeric, revenue jsonb, cost jsonb, gp jsonb, est_gp jsonb, proforma jsonb, rebate jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.home.view,fin.overview.view,fin.booking_profit.view}'::text[]);
  return query select * from public._fin_core_fin_profit_by_month(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_margin_alerts(p_company text, p_from date, p_to date, p_min_pct numeric DEFAULT 10)
 RETURNS TABLE(booking_id uuid, ref text, customer text, est_margin_pct numeric, actual_margin_pct numeric, gp jsonb, est_gp jsonb, reason text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.rep.margin_alerts.view}'::text[]);
  return query select * from public._fin_core_fin_margin_alerts(p_company, p_from, p_to, p_min_pct);
end$function$
;

CREATE OR REPLACE FUNCTION public.profit_actual(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(ff_shipment_id uuid, ref text, booking_type text, customer text, agent text, origin text, destination text, month date, sell_inr numeric, cost_zoho_inr numeric, cost_pending_inr numeric, no_rate integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.ff_rules_tenant(v_t) or not public.acc_gate('rep.gp.view', public.auth_role() = 'admin') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query
  with sell as (
    select i.ff_shipment_id as fid,
      sum(s.sgn * case when l.currency = 'INR' then l.qty * l.rate when l.ex_rate > 1 then l.qty * l.rate * l.ex_rate else 0 end) as inr,
      count(*) filter (where l.currency <> 'INR' and coalesce(l.ex_rate, 0) <= 1)::int as nr,
      min(i.invoice_date) as first_inv
    from public.invoices i
    join public.invoice_lines l on l.invoice_id = i.id
    cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) s
    where i.tenant_id = v_t and i.deleted_at is null and i.ff_shipment_id is not null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and s.sgn <> 0
    group by i.ff_shipment_id),
  cost as (
    select b.ff_shipment_id as fid,
      sum(case when exists (select 1 from public.zoho_bills z where z.bill_id = b.id and z.zoho_bill_id is not null) then (case when b.currency = 'INR' then b.amount else b.amount_inr end) else 0 end) as zinr,
      sum(case when exists (select 1 from public.zoho_bills z where z.bill_id = b.id and z.zoho_bill_id is not null) then 0 else (case when b.currency = 'INR' then b.amount else b.amount_inr end) end) as pinr
    from public.vendor_bills b where b.tenant_id = v_t and b.status <> 'Rejected' group by b.ff_shipment_id)
  select f.id, f.ref, f.booking_type, f.customer_name, coalesce(nullif(trim(f.agent_name), ''), nullif(trim(f.origin_agent_name), '')),
         coalesce(f.origin, ''), coalesce(f.destination, ''), date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date,
         coalesce(s.inr, 0), coalesce(c.zinr, 0), coalesce(c.pinr, 0), coalesce(s.nr, 0)
    from public.ff_shipments f left join sell s on s.fid = f.id left join cost c on c.fid = f.id
   where f.tenant_id = v_t and f.deleted_at is null and not f.is_test and (s.fid is not null or c.fid is not null)
     and (p_from is null or date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date >= date_trunc('month', p_from)::date)
     and (p_to is null or date_trunc('month', coalesce(s.first_inv, f.created_at::date))::date <= date_trunc('month', p_to)::date)
   order by f.ref;
end $function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_open_receivables(p_company text, p_day date)
 RETURNS TABLE(doc_id uuid, booking_id uuid, ref text, company text, party text, party_id uuid, doc_kind text, doc_no text, invoice_date date, due_date date, currency text, total numeric, balance numeric, balance_money jsonb, days_overdue integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid[] := public.fin_tenants(p_company);
begin
  return query
  select i.id, i.ff_shipment_id, s.ref, public.fin_kind(i.tenant_id), coalesce(nullif(trim(i.party_name), ''), 'Unknown'), i.party_id, i.doc_kind,
         coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.zoho_invoice_number, ''), '—'), i.invoice_date, i.due_date, coalesce(i.currency, 'INR'),
         x.total, x.bal,
         public.fin_m(x.bal * rc.r, case when i.currency = 'USD' then x.bal when ru.r is not null then x.bal * rc.r / ru.r end,
                      case when i.currency = 'USD' then x.bal else 0 end, case when rc.r is null or (coalesce(i.currency, 'INR') <> 'USD' and ru.r is null) then 1 else 0 end),
         case when i.due_date < p_day then (p_day - i.due_date) else 0 end
    from public.invoices i
    left join public.ff_shipments s on s.id = i.ff_shipment_id
    cross join lateral (select coalesce(i.grand_total, i.total_inr, 0) as total) t
    cross join lateral (select coalesce(sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0)), 0) as got from public.invoice_receipts r
                         where r.invoice_id = i.id and r.voided_at is null and not coalesce(r.is_test, false) and r.received_on <= p_day) g
    cross join lateral (select t.total, case when i.paid_at is not null and (i.paid_at at time zone 'Asia/Kolkata')::date <= p_day then 0 else greatest(t.total - g.got, 0) end as bal) x
    cross join lateral (select public.fin_rate(i.tenant_id, coalesce(i.currency, 'INR'), i.invoice_date) as r) rc
    cross join lateral (select public.fin_rate(i.tenant_id, 'USD', i.invoice_date) as r) ru
   where i.tenant_id = any(v_t) and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note') and i.invoice_date <= p_day
     and public.fin_doc_issued(i.locked_at, i.made_in_erp, i.zoho_status, i.status, i.deleted_at, i.cancelled_at, i.is_test)
     and (s.id is null or not coalesce(s.is_test, false))
     and x.bal > 0.005
   order by i.due_date nulls last, i.invoice_date;
end $function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_gp_per_teu(p_company text, p_from date, p_to date, p_by text)
 RETURNS TABLE(key text, teu numeric, gp jsonb, gp_per_teu jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      from public._fin_core_fin_booking_profit(p_company, p_from, p_to) r group by 1 order by 1;
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_leakage(p_company text, p_from date, p_to date)
 RETURNS TABLE(booking_id uuid, ref text, customer text, kind text, detail text, amount jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with bp as (select * from public._fin_core_fin_booking_profit(p_company, p_from, p_to)),
  nomonth as (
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
$function$
;

CREATE OR REPLACE FUNCTION public.fin_company_pnl(p_company text, p_from date, p_to date)
 RETURNS TABLE(company_id uuid, company text, month date, bookings integer, teu numeric, revenue jsonb, cost jsonb, gp jsonb, est_gp jsonb, proforma jsonb, rebate jsonb, unmatched_cost jsonb, fx_gain_loss jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.overview.view}'::text[]);
  return query select * from public._fin_core_fin_company_pnl(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_rebates(p_company text, p_from date, p_to date)
 RETURNS TABLE(booking_id uuid, ref text, profit_month date, agent_id text, agent text, line_name text, container_type text, containers numeric, currency text, prepaid boolean, paid_to_line jsonb, buy jsonb, rebate jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.agents.view}'::text[]);
  return query select * from public._fin_core_fin_rebates(p_company, p_from, p_to);
end$function$
;

CREATE OR REPLACE FUNCTION public.fin_sales(p_company text, p_from date, p_to date, p_by text)
 RETURNS TABLE(key text, bookings integer, teu numeric, revenue jsonb, gp jsonb, proforma jsonb, booking_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.sales.view}'::text[]);
  return query select * from public._fin_core_fin_sales(p_company, p_from, p_to, p_by);
end$function$
;

CREATE OR REPLACE FUNCTION public.rks_customer_profit(p_party uuid)
 RETURNS TABLE(month date, sell_inr numeric, cost_inr numeric, profit_inr numeric, bookings integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then return; end if;
  return query
  with b as (select f.id, date_trunc('month', f.created_at)::date as m from public.ff_shipments f
              where f.tenant_id = public.auth_tenant_id() and f.booking_party_id = p_party and f.deleted_at is null and not f.is_test and f.parent_id is null),
  s as (select i.ff_shipment_id as fid, sum(case when l.currency = 'INR' then x.sgn * l.qty * l.rate when l.ex_rate > 1 then x.sgn * l.qty * l.rate * l.ex_rate else 0 end) as v
          from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
          cross join lateral (select case i.doc_kind when 'Credit Note' then -1 when 'Tax Invoice' then 1 when 'Debit Note' then 1 else 0 end as sgn) x
         where i.tenant_id = public.auth_tenant_id() and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and x.sgn <> 0 group by 1),
  c as (select v.ff_shipment_id as fid, sum(case when v.currency = 'INR' then v.amount else v.amount_inr end) as v from public.vendor_bills v
         where v.tenant_id = public.auth_tenant_id() and v.status <> 'Rejected' group by 1)
  select b.m, coalesce(sum(s.v), 0), coalesce(sum(c.v), 0), coalesce(sum(s.v), 0) - coalesce(sum(c.v), 0), count(*)::int
    from b left join s on s.fid = b.id left join c on c.fid = b.id group by b.m order by b.m;
end $function$
;

CREATE OR REPLACE FUNCTION public.fin_booking_profit(p_company text, p_from date, p_to date, p_booking uuid DEFAULT NULL::uuid)
 RETURNS TABLE(booking_id uuid, ref text, company_id uuid, company text, profit_month date, customer text, customer_id uuid, booking_customer text, service text, lane text, agent_id text, agent text, containers integer, teu numeric, prepaid boolean, est_revenue jsonb, est_cost jsonb, est_rebate jsonb, est_gp jsonb, revenue jsonb, cost jsonb, gp jsonb, has_actual boolean, proforma jsonb, unmatched_bills integer, unmatched_cost jsonb, paid_to_line jsonb, buy jsonb, rebate jsonb, fx_gain_loss jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$#variable_conflict use_column
begin
  perform public.fin_gate('{fin.booking_profit.view,fin.drill.view}'::text[]);
  return query select * from public._fin_core_fin_booking_profit(p_company, p_from, p_to, p_booking);
end$function$
;

CREATE OR REPLACE FUNCTION public._fin_core_fin_margin_alerts(p_company text, p_from date, p_to date, p_min_pct numeric DEFAULT 10)
 RETURNS TABLE(booking_id uuid, ref text, customer text, est_margin_pct numeric, actual_margin_pct numeric, gp jsonb, est_gp jsonb, reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with r as (
    select b.*, case when public.fin_inr(b.est_revenue) <> 0 then round(public.fin_inr(b.est_gp) / public.fin_inr(b.est_revenue) * 100, 1) end as em,
           case when public.fin_inr(b.revenue) <> 0 then round(public.fin_inr(b.gp) / public.fin_inr(b.revenue) * 100, 1) end as am
      from public._fin_core_fin_booking_profit(p_company, p_from, p_to) b)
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
$function$
;

CREATE OR REPLACE FUNCTION public._fin_party_split(p_company text, p_from date, p_to date)
 RETURNS TABLE(booking_id uuid, party text, party_id uuid, share numeric, teu numeric, revenue jsonb, cost jsonb, gp jsonb, proforma jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with bp as (select * from public._fin_core_fin_booking_profit(p_company, p_from, p_to)),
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
$function$
;

drop function if exists public._rks_payable(uuid);
drop function if exists public._fin_counted(jsonb);
drop function if exists public._fin_margin(jsonb,jsonb);
drop function if exists public._rks_profit_only_admin();
