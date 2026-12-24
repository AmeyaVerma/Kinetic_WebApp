-- Undo of 3362_unbilled_and_rates_missing.sql. Undo 3361 after it, not before.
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
  l as (select * from public._fin_lines(public.fin_tenants(p_company)) y where y.booking_id in (select b.booking_id from b) and y.kind in ('proforma', 'est_sell', 'est_buy', 'est_rebate', 'est_incentive' /*2270*/))
  select b.booking_id, b.ref, b.company, b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made,
         case when b.sailed is not null then coalesce(p_today, current_date) - b.sailed end,
         exists (select 1 from l where l.booking_id = b.booking_id and l.kind = 'proforma'),
         public.fin_m(sum(case l.kind when 'est_sell' then l.inr when 'est_buy' then -l.inr when 'est_incentive' then -l.inr end /*1164 no rebate*/),
                      sum(case l.kind when 'est_sell' then l.usd when 'est_buy' then -l.usd when 'est_incentive' then -l.usd end /*1164 no rebate usd*/),
                      sum(case when l.currency = 'USD' then case l.kind when 'est_sell' then l.amount when 'est_buy' then -l.amount when 'est_incentive' then -l.amount end /*1164 no rebate amount*/ end),
                      count(*) filter (where l.kind like 'est_%' and (l.inr is null or l.usd is null)))
    from b join public.ff_shipments s on s.id = b.booking_id
    left join l on l.booking_id = b.booking_id and l.kind like 'est_%'
   group by b.booking_id, b.ref, b.company, b.booking_customer, s.booking_type, s.mode, b.lane, b.agent, b.status, b.sailed, b.made
   order by b.sailed nulls last, b.ref
$function$
;

drop function if exists public.rks_booking_line_invoices(uuid);
drop function if exists public.rks_rates_missing();
drop function if exists public.rks_unbilled();
drop function if exists public._rks_unbilled(uuid);
