-- Undo 1960: _fin_lines as it was before (no Zoho bills). The live definition of 19 Dec 2026, before 1960.
create or replace function public._fin_lines(p_tenants uuid[])
 returns table(booking_id uuid, tenant_id uuid, kind text, doc_id uuid, doc_no text, party_id uuid, party text, day date, currency text, amount numeric, qty numeric, inr numeric, usd numeric, detail text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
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
        ('est_rebate', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)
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
