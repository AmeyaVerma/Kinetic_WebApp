-- undo 3544
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
CREATE OR REPLACE FUNCTION public.kl_home_money(p_month date DEFAULT NULL::date)
 RETURNS TABLE(section text, line text, currency text, amount numeric, note text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_from date := date_trunc('month', coalesce(p_month, current_date))::date; v_to date;
begin
  if not (public.kl_on() and public.kl_sees_profit()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_to := (v_from + interval '1 month')::date;
  return query
  with bk as (
    select b.id from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and not coalesce(b.is_test, false)
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and b.etd >= v_from and b.etd < v_to
  ), ch as (
    select c.currency cur,
           sum(case when c.type = 'sell' and c.charge_name not ilike '%rebate%' then c.amount else 0 end) sell,
           sum(case when c.type = 'buy' and c.charge_name not ilike '%rebate%' then c.amount else 0 end) buy,
           sum(case when c.charge_name ilike '%rebate%' then c.amount else 0 end) rebate
      from public.booking_charges c join bk on bk.id = c.booking_id group by 1
  ), com as (
    select s.currency cur, sum(coalesce(l.agent_due, 0)) amt
      from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
     where s.tenant_id = public.auth_tenant_id() and s.month = v_from and l.kind = 'commission' and not coalesce(l.removed, false)
     group by 1
  ), cur as (select ch.cur from ch union select com.cur from com)
  select 'month', x.line, x.cur, x.amt, null::text from (
    select c.cur, 1 o, 'Sell' line, coalesce(ch.sell, 0) amt from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 2, 'Buy (slots, depot, haulage)', coalesce(ch.buy, 0) from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 3, 'Rebate', coalesce(ch.rebate, 0) from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 4, 'Agency commission', coalesce(com.amt, 0) from cur c left join com on com.cur = c.cur
    union all select c.cur, 5, 'Profit', coalesce(ch.sell, 0) - coalesce(ch.buy, 0) - coalesce(ch.rebate, 0) - coalesce(com.amt, 0)
      from cur c left join ch on ch.cur = c.cur left join com on com.cur = c.cur
  ) x order by x.cur, x.o;

  return query
  select 'dnd', 'Detention billed', d.currency, sum(d.amount), count(*)::text || ' box lines'
    from public.dnd_billing d
   where d.tenant_id = public.auth_tenant_id() and d.status <> 'cancelled' and d.created_at >= v_from and d.created_at < v_to
   group by d.currency;

  return query
  select 'dnd', 'Detention waived', null::text, null::numeric,
         coalesce(sum(w.days), 0)::text || ' days, ' || count(*)::text || ' approvals'
    from public.dnd_waivers w
   where w.tenant_id = public.auth_tenant_id() and w.created_at >= v_from and w.created_at < v_to
  having count(*) > 0;

  return query
  select 'dnd', case when e.charge_to = 'kinetic' then 'M&R on Kinetic''s own account' else 'M&R recovered from customers and agents' end,
         lc.currency, sum(lc.amount), count(distinct e.id)::text || ' estimates'
    from public.mnr_estimates e
    join public.approvals a on a.id = e.approval_id and a.status = 'Approved' and a.decided_at >= v_from and a.decided_at < v_to
    join public.mnr_estimate_lines l on l.estimate_id = e.id
    join public.mnr_estimate_line_costs lc on lc.line_id = l.id
   where e.tenant_id = public.auth_tenant_id()
   group by 1, 2, 3;

  return query
  select 'dnd', 'Lease income', l.currency,
         sum(coalesce(l.per_diem, 0) * greatest(0, least(coalesce(lb.off_at::date, current_date + 1), v_to, current_date + 1) - greatest(lb.on_at::date, v_from))),
         count(distinct lb.container_id)::text || ' boxes out'
    from public.kl_leases l join public.kl_lease_boxes lb on lb.lease_id = l.id
   where l.tenant_id = public.auth_tenant_id() and l.direction = 'out'
     and lb.on_at::date < v_to and (lb.off_at is null or lb.off_at::date >= v_from)
   group by l.currency;
end $function$
;
drop function if exists public._kl_agent_month_money(date);
drop function if exists public._kl_port_month_money(date);
delete from public._functions_before where migration = 3544 and signature = '(done)';
