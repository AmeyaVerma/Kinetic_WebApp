-- Read-only proof for 1164 (run from supabase/migrations with psql, after 0850-0853, 0941, 0945). Everything is rolled back.
-- Checks the rebate rule on plain numbers, the trigger on one real RKS rate row, the agent SOA month on the 3 latest real
-- RKS agent months, and that the profit engine's estimated GP is now sell − buy.
begin;
\i 1164_rks_agent_rates_payable_to_line.sql

-- 1. The rule: Rebate from agent = Payable to line − Buy, never below 0; blank Payable to line = no rebate
select case when public.agent_rate_rebate(900, 950, 0) = 50 and public.agent_rate_rebate(1000, 950, 0) = 0
             and public.agent_rate_rebate(900, null, 0) = 0 and public.agent_rate_rebate(900, null, 40) = 40
            then 'PROOF OK: rebate rule (900/950 → 50, 1000/950 → 0, blank → 0, older typed rebate kept)'
            else 'PROOF FAILED: rebate rule' end as rule_check;

-- 2. The trigger on one real RKS rate row (changed inside this transaction only)
create temp table one on commit drop as
select r.ff_shipment_id, r.container_type, r.buy_rate from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
 where public.is_rks_tenant(s.tenant_id) and r.buy_rate > 0 order by r.updated_at desc limit 1;
update public.ff_agent_rates a set line_paid_rate = o.buy_rate + 50 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.rebate_rate = 50 then 'PROOF OK: Payable to line = Buy + 50 gives a rebate of 50' else 'PROOF FAILED: rebate ' || a.rebate_rate end as typed_paid
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
update public.ff_agent_rates a set buy_rate = o.buy_rate + 20 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.rebate_rate = 30 and a.line_paid_rate = o.buy_rate + 50 then 'PROOF OK: Buy up 20 keeps Payable to line, rebate 30' else 'PROOF FAILED: rebate ' || a.rebate_rate end as buy_changed
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
update public.ff_agent_rates a set line_paid_rate = null from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.rebate_rate = 0 and a.line_paid_rate is null then 'PROOF OK: blank Payable to line, no rebate' else 'PROOF FAILED: rebate ' || a.rebate_rate end as blank_paid
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
rollback;

begin;
\i 1164_rks_agent_rates_payable_to_line.sql
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' order by p.name limit 1;

create temp table pick on commit drop as
select s.agent_ref as agent_id, a.name as agent, date_trunc('month', (s.created_at at time zone 'Asia/Kolkata'))::date as month, count(distinct s.id) as bookings
  from public.ff_shipments s join public.agents a on a.id = s.agent_ref
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
   and exists (select 1 from public.ff_agent_rates r where r.ff_shipment_id = s.id)
 group by 1, 2, 3 order by 3 desc, 4 desc limit 3;

-- 3. The SOA month: rows, then the checks
select p.agent, p.month, x.line_no, x.row_kind, x.ref, x.sizes, x.currency, x.sell, x.buy, x.profit, x.paid_to_line, x.rebate, x.paid_to_agent, x.debit_note
  from pick p cross join lateral public.agent_soa_month(p.agent_id, p.month) x order by p.month desc, p.agent, x.line_no;
select case when bool_and(x.profit = x.sell - x.buy) and bool_and(x.rebate >= 0)
             and bool_and(x.row_kind <> 'Prepaid booking' or (x.rebate = 0 and x.paid_to_line is null))
            then 'PROOF OK: profit = sell − buy, no negative rebate, prepaid rows sell and buy only' else 'PROOF FAILED: SOA rows' end as soa_rows
  from pick p cross join lateral public.agent_soa_month(p.agent_id, p.month) x where x.row_kind in ('Booking', 'Prepaid booking');
select case when bool_and(t.debit_note = t.rebate + t.extra_charges and t.net = t.debit_note - t.paid_to_agent and t.profit = t.sell - t.buy)
            then 'PROOF OK: debit note = rebate + extra charges, profit = sell − buy' else 'PROOF FAILED: SOA totals' end as soa_totals
  from pick p cross join lateral public.agent_soa_month_total(p.agent_id, p.month) t;

-- 4. Profit engine: estimated GP = estimated revenue − estimated cost (the rebate is no longer added on top)
select case when bool_and(public.fin_inr(b.est_gp) = public.fin_inr(b.est_revenue) - public.fin_inr(b.est_cost))
            then 'PROOF OK: est GP = est revenue − est cost' else 'PROOF FAILED: est GP' end as engine_check
  from public.fin_booking_profit('rks', (now() - interval '3 months')::date, now()::date) b;
rollback;
