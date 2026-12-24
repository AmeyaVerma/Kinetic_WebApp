-- 3361: the Finance pages and the profit reports of RKS use the figures of 3360 (F57, F62, F84, F169, F170).
--
-- Before: Finance > Profit dashboard, Booking profit, Sales and GP, GP per TEU, Margin alerts, Customer profitability, Agent scorecard and
-- Leakage read a cost list RKS does not use (vendor_bills, empty), so profit was 100% of sales, and left out dollar lines when the day had no
-- saved exchange rate. Reports > Actual profit and Profit USD/INR, and the customer page, did the same.
-- Now: sales are the booking's sales invoices (proformas too, less credit notes), cost is its line invoices, and profit is the Company
-- report's. A booking with something missing has no profit: it is counted as "not complete" ('open' in the amount) and its sales stay out of
-- the margin ('on' is the sales the profit was made on). Kinetic and Fedrex are worked out exactly as before.
-- Profit is refused to anyone but an Admin at RKS, whatever is ticked.
-- Needs 3360.

create function pg_temp.patch(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v text := pg_get_functiondef(p_fn::regprocedure); n int := (length(v) - length(replace(v, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '3361: % holds the text % times: %', p_fn, n, left(p_old, 80); end if;
  execute replace(v, p_old, p_new);
end $$;

create function public._rks_profit_only_admin() returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.is_rks_tenant(public.auth_tenant_id()) and not coalesce(public.is_admin(), false) then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
end $$;

-- ── amounts: keep 'open' (bookings not complete) and 'on' (sales behind the profit) when present ─────────────────────────────
create or replace function public.fin_m_add(a jsonb, b jsonb) returns jsonb language sql immutable set search_path to 'public' as $$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) + coalesce((b->>'inr')::numeric, 0), coalesce((a->>'usd')::numeric, 0) + coalesce((b->>'usd')::numeric, 0),
                      coalesce((a->>'usd_part')::numeric, 0) + coalesce((b->>'usd_part')::numeric, 0), coalesce((a->>'no_rate')::bigint, 0) + coalesce((b->>'no_rate')::bigint, 0))
      || case when a ? 'on' or b ? 'on' then jsonb_build_object('on', coalesce((a->>'on')::numeric, 0) + coalesce((b->>'on')::numeric, 0), 'open', coalesce((a->>'open')::numeric, 0) + coalesce((b->>'open')::numeric, 0)) else '{}'::jsonb end $$;
create or replace function public.fin_m_scale(a jsonb, k numeric) returns jsonb language sql immutable set search_path to 'public' as $$
  select public.fin_m(coalesce((a->>'inr')::numeric, 0) * k, coalesce((a->>'usd')::numeric, 0) * k, coalesce((a->>'usd_part')::numeric, 0) * k, coalesce((a->>'no_rate')::bigint, 0))
      || case when a ? 'on' then jsonb_build_object('on', round(coalesce((a->>'on')::numeric, 0) * k, 2), 'open', coalesce((a->>'open')::numeric, 0)) else '{}'::jsonb end $$;
create or replace function public.fin_m_div(a jsonb, d numeric) returns jsonb language sql immutable set search_path to 'public' as $$
  select case when coalesce(d, 0) = 0 then null else
    public.fin_m(coalesce((a->>'inr')::numeric, 0) / d, coalesce((a->>'usd')::numeric, 0) / d, coalesce((a->>'usd_part')::numeric, 0) / d, coalesce((a->>'no_rate')::bigint, 0))
      || case when a ? 'on' then jsonb_build_object('on', coalesce((a->>'on')::numeric, 0), 'open', coalesce((a->>'open')::numeric, 0)) else '{}'::jsonb end end $$;

-- whether a booking's profit counts (always, outside RKS), and the margin on the sales it was made on
create function public._fin_counted(p_gp jsonb) returns boolean language sql immutable set search_path to 'public' as $$ select not (p_gp ? 'on') or (p_gp->>'on')::numeric <> 0 $$;
create function public._fin_margin(p_gp jsonb, p_rev jsonb) returns numeric language sql immutable set search_path to 'public' as $$
  select case when p_gp ? 'on' then case when (p_gp->>'on')::numeric <> 0 then round(public.fin_inr(p_gp) / (p_gp->>'on')::numeric * 100, 1) end
              when public.fin_inr(p_rev) <> 0 then round(public.fin_inr(p_gp) / public.fin_inr(p_rev) * 100, 1) end $$;

-- ── exchange rate: at RKS a day with no saved rate takes the last one before it, or the first one there is ───────────────────
create or replace function public.fin_rate(p_tenant uuid, p_currency text, p_day date) returns numeric language sql stable security definer set search_path to 'public' as $$
  select case when coalesce(p_currency, 'INR') = 'INR' then 1::numeric
              else coalesce((select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_date = p_day and r.rate_inr > 0),
                case when p_day is not null and public.is_rks_tenant(p_tenant) then coalesce(
                  (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_date < p_day and r.rate_inr > 0 order by r.rate_date desc limit 1),
                  (select r.rate_inr from public.fx_rates r where r.tenant_id = p_tenant and r.currency = p_currency and r.rate_date > p_day and r.rate_inr > 0 order by r.rate_date limit 1)) end) end $$;

-- ── what RKS owes: open Zoho bills, and uploaded line invoices with no Zoho bill yet; the group companies left out ───────────
create function public._rks_payable(p_tenant uuid) returns table(doc_id text, src text, doc_no text, vendor text, doc_date date, due_date date, inr numeric, total_inr numeric, ff_shipment_id uuid)
language sql stable security definer set search_path to 'public' as $$
  with docs as (select p.*, public._purchase_zoho_bill(p) zb from public.sales_purchase_docs p where p.tenant_id = p_tenant and p.removed_at is null and p.confirmed_at is not null and p.id not in (select c.doc_id from public._purchase_copies(p_tenant) c)),
  rd as (select d.id, d.vendor, d.ff_shipment_id, (d.created_at at time zone 'Asia/Kolkata')::date at, public._purchase_read_bill(d.p) b from (select x.id, x.vendor, x.ff_shipment_id, x.created_at, p from docs x join public.sales_purchase_docs p on p.id = x.id where x.zb is null) d)
  select z.zoho_id, 'zoho', z.number, coalesce(nullif(trim(z.party_name), ''), 'Unknown'), z.doc_date, z.due_date, round(z.balance * coalesce(z.exchange_rate, 1)), round(z.total * coalesce(z.exchange_rate, 1)),
         coalesce(case when public._zoho_books_counts(z) then z.ff_shipment_id end, (select d.ff_shipment_id from docs d where d.zb ->> 'id' = z.zoho_id limit 1))
    from public.zoho_books_docs z where z.tenant_id = p_tenant and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and round(z.balance * coalesce(z.exchange_rate, 1)) >= 1 and not public._rks_sister(z.party_name)
  union all
  select rd.id::text, 'erp', rd.b ->> 'no', coalesce(nullif(trim(rd.vendor), ''), 'Unknown'), coalesce((rd.b ->> 'date')::date, rd.at), (rd.b ->> 'due')::date, (rd.b ->> 'bal')::numeric, (rd.b ->> 'inr')::numeric, rd.ff_shipment_id
    from rd where (rd.b ->> 'bal')::numeric >= 1 and not public._rks_sister(rd.vendor) $$;

-- ── the lines behind every Finance figure ────────────────────────────────────────────────────────────────────────────────────
select pg_temp.patch('public._fin_lines(uuid[])', 'with b as (select * from public._fin_bookings(p_tenants)),', 'with b as (select * from public._fin_bookings(p_tenants)),
  -- 3361: at RKS the documents and line invoices come from the one definition (3360); the lists below serve the other companies
  own as (select coalesce(array_agg(t), ''{}'') a from unnest(p_tenants) t where not public.is_rks_tenant(t)),
  rks as (
    select d.ff_shipment_id as bid, t.id as tenant_id, k.kind, d.invoice_id as doc_id, d.doc_no, d.party_id, d.party, d.day, ''INR''::text as currency, d.net_inr as amount, null::numeric as qty, d.doc_kind as detail
      from public.tenants t cross join lateral public._rks_sales_docs(t.id) d cross join lateral (values (''revenue''), (''proforma'')) k(kind)
     where t.id = any(p_tenants) and public.is_rks_tenant(t.id) and (k.kind = ''revenue'' or d.doc_kind = ''Proforma'')
    union all
    select c.ff_shipment_id, t.id, case when c.known then ''cost'' else ''cost_unmatched'' end, md5(t.id::text || '':line_bill:'' || c.bill_id)::uuid, c.doc_no, null::uuid, c.vendor, c.day, ''INR'', c.net_inr, null::numeric, ''Line invoice''
      from public.tenants t cross join lateral public._rks_line_bills(t.id) c where t.id = any(p_tenants) and public.is_rks_tenant(t.id)),');
select pg_temp.patch('public._fin_lines(uuid[])', 'where i.tenant_id = any(p_tenants) and i.ff_shipment_id in', 'where i.tenant_id = any((select a from own)::uuid[]) and i.ff_shipment_id in');
select pg_temp.patch('public._fin_lines(uuid[])', 'where v.tenant_id = any(p_tenants) and v.ff_shipment_id in', 'where v.tenant_id = any((select a from own)::uuid[]) and v.ff_shipment_id in');
select pg_temp.patch('public._fin_lines(uuid[])', 'where z.tenant_id = any(p_tenants) and z.kind = ''bill''', 'where z.tenant_id = any((select a from own)::uuid[]) and z.kind = ''bill''');
select pg_temp.patch('public._fin_lines(uuid[])', 'union all select * from est)', 'union all select * from est union all select * from rks where rks.bid in (select b.booking_id from b))');

-- ── profit per booking ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.patch('public._fin_core_fin_booking_profit(text,date,date,uuid)', '  party as (
    select distinct on', '  rp as (select p.* from unnest(v_t) t cross join lateral public._rks_profit(t) p where public.is_rks_tenant(t)), -- 3361
  party as (
    select distinct on');
select pg_temp.patch('public._fin_core_fin_booking_profit(text,date,date,uuid)', '         public.fin_m_sub(coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0))), coalesce(a.has_act, false),',
'         case when not public.is_rks_tenant(b.tenant_id) then public.fin_m_sub(coalesce(a.rev, public.fin_m(0, 0, 0, 0)), coalesce(a.cst, public.fin_m(0, 0, 0, 0)))
              when rp.complete then public.fin_m(rp.profit_inr, rp.profit_inr / nullif(public.fin_rate(b.tenant_id, ''USD'', coalesce(b.profit_day, b.made)), 0), 0, 0) || jsonb_build_object(''on'', rp.sales_inr, ''open'', 0)
              else public.fin_m(0, 0, 0, 0) || jsonb_build_object(''on'', 0, ''open'', case when coalesce(a.has_act, false) then 1 else 0 end, ''missing'', array_to_string(rp.missing, '', '')) end, coalesce(a.has_act, false),');
select pg_temp.patch('public._fin_core_fin_booking_profit(text,date,date,uuid)', '    left join fx on fx.booking_id = b.booking_id', '    left join fx on fx.booking_id = b.booking_id
    left join rp on rp.booking_id = b.booking_id');

-- split of a booking between two customers: the profit goes by their share of the sales
select pg_temp.patch('public._fin_party_split(text,date,date)', 'public.fin_m_sub(p.m, public.fin_m_scale(bp.cost, p.share)), public.fin_m_scale(bp.proforma, p.share)', 'case when bp.gp ? ''on'' then public.fin_m_scale(bp.gp, p.share) else public.fin_m_sub(p.m, public.fin_m_scale(bp.cost, p.share)) end, public.fin_m_scale(bp.proforma, p.share)');
select pg_temp.patch('public._fin_core_fin_customer_profit(text,date,date)', 'case when public.fin_inr(s.rev) <> 0 then round(public.fin_inr(s.gp) / public.fin_inr(s.rev) * 100, 1) end', 'public._fin_margin(s.gp, s.rev)');
select pg_temp.patch('public._fin_core_fin_margin_alerts(text,date,date,numeric)', 'case when public.fin_inr(b.revenue) <> 0 then round(public.fin_inr(b.gp) / public.fin_inr(b.revenue) * 100, 1) end as am', 'public._fin_margin(b.gp, b.revenue) as am');
select pg_temp.patch('public._fin_core_fin_gp_per_teu(text,date,date,text)', 'public.fin_m_div(public.fin_m_sum(x.gp), sum(x.teu))', 'public.fin_m_div(public.fin_m_sum(x.gp), sum(x.teu) filter (where public._fin_counted(x.gp)))');
select pg_temp.patch('public._fin_core_fin_gp_per_teu(text,date,date,text)', 'public.fin_m_div(public.fin_m_sum(r.gp), sum(r.teu))', 'public.fin_m_div(public.fin_m_sum(r.gp), sum(r.teu) filter (where public._fin_counted(r.gp)))');
select pg_temp.patch('public._fin_core_fin_owner_figures(text,date)', 'coalesce(sum(r.teu) filter (where r.profit_month = m0), 0), coalesce(sum(r.teu) filter (where r.profit_month = m1), 0)', 'coalesce(sum(r.teu) filter (where r.profit_month = m0 and public._fin_counted(r.gp)), 0), coalesce(sum(r.teu) filter (where r.profit_month = m1 and public._fin_counted(r.gp)), 0)');
-- what was open at the end of last month cannot be told from today's Zoho balances, so RKS shows no comparison
select pg_temp.patch('public._fin_core_fin_owner_figures(text,date)', '  return jsonb_build_object(
    ''month'', m0,', '  if exists (select 1 from unnest(v_t) t where public.is_rks_tenant(t)) then od1 := ''null''::jsonb; pay1 := ''null''::jsonb; end if;
  return jsonb_build_object(
    ''month'', m0,');

-- Leakage: at RKS it names what each booking still misses
select pg_temp.patch('public._fin_core_fin_leakage(text,date,date)', 'where public.fin_inr(r.proforma) <> 0 and public.fin_inr(r.revenue) = 0
  union all', 'where public.fin_inr(r.proforma) <> 0 and public.fin_inr(r.revenue) = case when r.gp ? ''on'' then public.fin_inr(r.proforma) else 0 end
  union all
  select r.booking_id, r.ref, r.customer, ''Profit not complete'', ''Missing: '' || (r.gp->>''missing''), r.revenue
    from bp r where coalesce(r.gp->>''missing'', '''') <> ''''
  union all');

-- ── money open, both ways ────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.patch('public._fin_core_fin_open_receivables(text,date)', 'where i.tenant_id = any(v_t) and i.type = ''AR'' and i.doc_kind in (''Tax Invoice'', ''Debit Note'') and i.invoice_date <= p_day', 'where i.tenant_id = any(v_t) and not public.is_rks_tenant(i.tenant_id) and i.type = ''AR'' and i.doc_kind in (''Tax Invoice'', ''Debit Note'') and i.invoice_date <= p_day');
select pg_temp.patch('public._fin_core_fin_open_receivables(text,date)', '   order by i.due_date nulls last, i.invoice_date;', '  union all -- 3361: RKS, what customers owe by the one definition
  select case when o.src = ''erp'' then o.doc_id::uuid else md5(t.id::text || '':zoho_invoice:'' || o.doc_id)::uuid end, o.ff_shipment_id, s.ref, public.fin_kind(t.id), o.party, o.party_id, o.doc_kind, o.doc_no, o.doc_date, o.due_date, o.currency, o.balance, o.balance,
         public.fin_m(o.inr, o.inr / nullif(public.fin_rate(t.id, ''USD'', o.doc_date), 0), case when o.currency = ''USD'' then o.balance else 0 end, 0), case when o.due_date < p_day then (p_day - o.due_date) else 0 end
    from public.tenants t cross join lateral public._rks_owed(t.id) o left join public.ff_shipments s on s.id = o.ff_shipment_id
   where t.id = any(v_t) and public.is_rks_tenant(t.id) and o.part <> ''group'' and o.doc_date <= p_day
   order by 10 nulls last, 9;');
select pg_temp.patch('public._fin_core_fin_open_payables(text,date)', 'where v.tenant_id = any(v_t) and coalesce(v.status, '''') not in (''Rejected'', ''Paid'') and v.bill_date <= p_day', 'where v.tenant_id = any(v_t) and not public.is_rks_tenant(v.tenant_id) and coalesce(v.status, '''') not in (''Rejected'', ''Paid'') and v.bill_date <= p_day');
select pg_temp.patch('public._fin_core_fin_open_payables(text,date)', '   order by v.due_date nulls last, v.bill_date;', '  union all -- 3361: RKS keeps its bills in Zoho and as uploaded line invoices
  select md5(t.id::text || '':payable:'' || o.doc_id)::uuid, o.ff_shipment_id, s.ref, public.fin_kind(t.id), o.vendor, o.doc_no, o.doc_date, o.due_date, ''INR'', o.total_inr, o.inr,
         public.fin_m(o.inr, o.inr / nullif(public.fin_rate(t.id, ''USD'', o.doc_date), 0), 0, 0), o.src = ''zoho''
    from public.tenants t cross join lateral public._rks_payable(t.id) o left join public.ff_shipments s on s.id = o.ff_shipment_id
   where t.id = any(v_t) and public.is_rks_tenant(t.id) and o.doc_date <= p_day
   order by 8 nulls last, 7;');

-- Finance > Receivables: the same list, proformas and the group companies marked by their kind and name
select pg_temp.patch('public.fin_staff_ar(text,date,date)', '  v_zb := coalesce(public.zoho_books_can_view(), false);', '  v_zb := coalesce(public.zoho_books_can_view(), false);
  if p_mode = ''open'' and public.is_rks_tenant(v_t) then -- 3361
    return query
    select o.src, o.doc_id, o.doc_no, case when o.src = ''zoho'' then ''Zoho invoice'' else o.doc_kind end, o.party, o.doc_date, o.due_date, o.currency, coalesce(i.subtotal, z.sub_total), coalesce(i.tax_total, z.tax_total), q.total, round(q.total * q.k, 2),
           g.cash, g.tds, o.balance, o.inr, case when o.src = ''zoho'' then public._fin_staff_zoho_status(z.status, z.balance, z.total, z.due_date) when g.cash + g.tds > 0.005 then ''Part paid'' when coalesce(o.due_date, o.doc_date) < v_today then ''Overdue'' else ''Pending'' end,
           case when o.src = ''erp'' or v_zb then s.ref end::text, case when o.src = ''erp'' or v_zb then o.ff_shipment_id end
      from public._rks_owed(v_t) o
      left join public.invoices i on o.src = ''erp'' and i.id = case when o.src = ''erp'' then o.doc_id::uuid end
      left join public.zoho_books_docs z on o.src = ''zoho'' and z.tenant_id = v_t and z.kind = ''invoice'' and z.zoho_id = o.doc_id
      left join public.ff_shipments s on s.id = o.ff_shipment_id
      cross join lateral (select case when i.id is not null then round(coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id), 2) else z.total end total, case when o.balance <> 0 then o.inr / o.balance else 1 end k) q
      left join lateral (select coalesce(sum(r.amount), 0) cash, coalesce(sum(r.tds_amount), 0) tds from public.invoice_receipts r where o.src = ''erp'' and r.invoice_id = i.id and r.voided_at is null) g on o.src = ''erp''
     order by 6 desc nulls last, 3 desc;
    return;
  end if;');

-- ── Reports and the customer page ────────────────────────────────────────────────────────────────────────────────────────────
-- they add up bookings with nothing missing; cost is sales less profit, so a Prepaid booking comes out right too
select pg_temp.patch('public.profit_actual(date,date)', '  return query
  with sell as (', '  if public.is_rks_tenant(v_t) then -- 3361
    perform public._rks_profit_only_admin();
    return query
    select f.id, f.ref, f.booking_type, f.customer_name, coalesce(nullif(trim(f.agent_name), ''''), nullif(trim(f.origin_agent_name), '''')), coalesce(f.origin, ''''), coalesce(f.destination, ''''), m.d, p.sales_inr, p.sales_inr - p.profit_inr, 0::numeric, 0
      from public._rks_profit(v_t) p join public.ff_shipments f on f.id = p.booking_id
      cross join lateral (select date_trunc(''month'', coalesce((select min(d.day) from public.invoices i join lateral (select i.invoice_date as day) d on true where i.ff_shipment_id = f.id and i.type = ''AR'' and i.doc_kind = ''Tax Invoice'' and i.deleted_at is null and coalesce(i.status, '''') not in (''Cancelled'', ''Void'', ''Draft'')), f.created_at::date))::date d) m
     where p.complete and (p_from is null or m.d >= date_trunc(''month'', p_from)::date) and (p_to is null or m.d <= date_trunc(''month'', p_to)::date)
     order by f.ref;
    return;
  end if;
  return query
  with sell as (');

create or replace function public.profit_by_shipment()
returns table(ff_shipment_id uuid, ref text, customer text, sell_usd numeric, sell_inr_total numeric, sell_usd_no_rate integer, cost_usd numeric, cost_inr_total numeric, cost_usd_no_rate integer)
language sql stable security definer set search_path to 'public' as $$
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
    group by b.ff_shipment_id),
  other as (
    select f.id, f.ref, f.customer_name, coalesce(s.usd, 0) su, coalesce(s.inr, 0) si, coalesce(s.nr, 0) sn, coalesce(c.usd, 0) cu, coalesce(c.inr, 0) ci, coalesce(c.nr, 0) cn
      from public.ff_shipments f
      left join sell s on s.fid = f.id left join cost c on c.fid = f.id
     where not public.is_rks_tenant(public.auth_tenant_id()) and public.acc_gate('rep.gp.view', public.auth_role() = 'admin') and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null and not f.is_test
       and (s.fid is not null or c.fid is not null)),
  rks as ( -- 3361: bookings with nothing missing, by the one definition; dollars at the day's rate
    select f.id, f.ref, f.customer_name, round(p.sales_inr / nullif(x.r, 0), 2) su, p.sales_inr si, 0 sn, round((p.sales_inr - p.profit_inr) / nullif(x.r, 0), 2) cu, p.sales_inr - p.profit_inr ci, 0 cn
      from (select public.auth_tenant_id() id where public.is_admin() and public.is_rks_tenant(public.auth_tenant_id())) t cross join lateral public._rks_profit(t.id) p join public.ff_shipments f on f.id = p.booking_id
      cross join lateral (select public.fin_rate(t.id, 'USD', f.created_at::date) r) x where p.complete)
  select * from other union all select * from rks order by 2 $$;

select pg_temp.patch('public.rks_customer_profit(uuid)', '  return query
  with b as (', '  if public.is_rks_tenant(public.auth_tenant_id()) then -- 3361: bookings with nothing missing, by the one definition
    return query select date_trunc(''month'', f.created_at)::date, sum(p.sales_inr), sum(p.sales_inr - p.profit_inr), sum(p.profit_inr), count(*)::int
      from public._rks_profit(public.auth_tenant_id()) p join public.ff_shipments f on f.id = p.booking_id where p.complete and f.booking_party_id = p_party group by 1 order by 1;
    return;
  end if;
  return query
  with b as (');

-- the monthly pack's money lines, from the same lists
select pg_temp.patch('public.monthly_pack(date)', '  select jsonb_build_object(''bookings'', count(*), ''sell_inr''', '  if public.is_rks_tenant(v_t) then -- 3361
    select jsonb_build_object(''open_invoices'', count(*), ''outstanding_inr'', coalesce(sum(o.inr), 0), ''overdue_inr'', coalesce(sum(o.inr) filter (where o.due_date < v_today), 0), ''foreign_currency_open'', 0) into v_rec from public._rks_owed(v_t) o where o.part <> ''group'' and o.doc_date < v_next;
    select jsonb_build_object(''open_bills'', count(*), ''outstanding_inr'', coalesce(sum(o.inr), 0)) into v_pay from public._rks_payable(v_t) o where o.doc_date < v_next;
  end if;
  select jsonb_build_object(''bookings'', count(*), ''sell_inr''');

-- Line freight: a buy or sell left at 0 is a rate not entered, not a free one
select pg_temp.patch('public.fin_line_freight(date,date,uuid)', 'sum(q.n * r.sell_rate * c.k) as sell, sum(q.n * r.buy_rate * c.k) as buy,', 'sum(q.n * nullif(r.sell_rate, 0) * c.k) as sell, sum(q.n * nullif(r.buy_rate, 0) * c.k) as buy, bool_and(coalesce(r.sell_rate, 0) <> 0) as has_sell, bool_and(coalesce(r.buy_rate, 0) <> 0) as has_buy,');
select pg_temp.patch('public.fin_line_freight(date,date,uuid)', 'round(coalesce(rt.sell, 0) - coalesce(rt.buy, 0) - coalesce(rt.inc, 0), 2),', 'case when rt.has_sell and rt.has_buy then round(rt.sell - rt.buy - coalesce(rt.inc, 0), 2) end,');
select pg_temp.patch('public.fin_line_freight(date,date,uuid)', 'case when coalesce(ln.fr_usd, 0) > 0 then round(coalesce(rt.sell, 0) - (ln.fr_usd', 'case when coalesce(ln.fr_usd, 0) > 0 and rt.has_sell then round(coalesce(rt.sell, 0) - (ln.fr_usd');

-- ── only an Admin sees a profit at RKS, whatever is ticked ───────────────────────────────────────────────────────────────────
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('fin_booking_profit', 'fin_profit_by_month', 'fin_sales', 'fin_agent_profit', 'fin_rebates', 'fin_gp_per_teu', 'fin_leakage', 'fin_margin_alerts', 'fin_agent_scorecard', 'fin_customer_profit', 'fin_company_pnl', 'fin_owner_figures') loop
    perform pg_temp.patch(f::text, 'perform public.fin_gate(', 'perform public._rks_profit_only_admin(); perform public.fin_gate(');
  end loop;
end $$;
do $$ declare f text; begin
  foreach f in array array['_rks_payable(uuid)', '_fin_counted(jsonb)', '_fin_margin(jsonb,jsonb)', '_rks_profit_only_admin()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end $$;
