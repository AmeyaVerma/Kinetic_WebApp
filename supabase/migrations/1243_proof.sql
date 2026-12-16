-- Read-only proof for 1243 (run from supabase/migrations with psql, after 1164). Everything is rolled back.
begin;

-- 0. BEFORE: every collect row whose figures 1243 changes (booking, type, old and new Buy / Rebate / Payable to line)
with x as (
  select r.id, s.ref, r.container_type, r.currency, r.sell_rate, r.buy_rate, r.rebate_rate, r.line_paid_rate,
         coalesce(r.line_paid_rate, case when r.buy_rate + r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end) as paid
    from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
   where not public.booking_prepaid(r.ff_shipment_id)),
y as (select x.*, least(greatest(x.rebate_rate, 0), coalesce(x.paid, 0)) as new_rebate from x)
select ref, container_type, currency, sell_rate,
       buy_rate as old_buy, greatest(coalesce(paid, 0) - new_rebate, 0) as new_buy,
       rebate_rate as old_rebate, new_rebate, line_paid_rate as old_paid, paid as new_paid,
       case when buy_rate <> greatest(coalesce(paid, 0) - new_rebate, 0) then 'BUY CHANGES (profit changes)' else 'figures filled in only' end as what
  from y
 where line_paid_rate is distinct from paid or rebate_rate is distinct from new_rebate or buy_rate is distinct from greatest(coalesce(paid, 0) - new_rebate, 0)
 order by what, ref;

\i 1243_agent_rates_buy_from_rebate.sql
rollback;

begin;
\i 1243_agent_rates_buy_from_rebate.sql

-- 1. The rebate every reader uses: as typed, capped at Payable to line
select case when public.agent_rate_rebate(0, 1000, 50) = 50 and public.agent_rate_rebate(999, 1000, 50) = 50
             and public.agent_rate_rebate(0, 40, 50) = 40 and public.agent_rate_rebate(0, null, 30) = 30
            then 'PROOF OK: rebate as typed (50 of 1000 → 50, whatever Buy is; 50 of 40 → 40; no Payable to line → 30)'
            else 'PROOF FAILED: rebate rule' end as rule_check;

-- 2. The trigger on one real collect RKS rate row (changed inside this transaction only)
create temp table one on commit drop as
select r.ff_shipment_id, r.container_type from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
 where public.is_rks_tenant(s.tenant_id) and not public.booking_prepaid(r.ff_shipment_id) order by r.updated_at desc limit 1;
-- what save_agent_rates does: the row first (Buy 950, Rebate 50), then Payable to line 1000
update public.ff_agent_rates a set buy_rate = 950, rebate_rate = 50 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
update public.ff_agent_rates a set line_paid_rate = 1000 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.buy_rate = 950 and a.rebate_rate = 50 then 'PROOF OK: Payable to line 1000 − Rebate 50 = Buy 950' else 'PROOF FAILED: buy ' || a.buy_rate end as save_check
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
-- Payable to line up to 1100, rebate kept: Buy follows
update public.ff_agent_rates a set buy_rate = 1050 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
update public.ff_agent_rates a set line_paid_rate = 1100 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.buy_rate = 1050 and a.rebate_rate = 50 then 'PROOF OK: Payable to line 1100 − 50 = Buy 1050' else 'PROOF FAILED: buy ' || a.buy_rate end as paid_up
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
-- a Buy typed by an older screen does not stick on a collect booking
update public.ff_agent_rates a set buy_rate = 700 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.buy_rate = 1050 then 'PROOF OK: typed Buy ignored, Buy stays Payable to line − Rebate' else 'PROOF FAILED: buy ' || a.buy_rate end as typed_buy
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);
-- rebate up to 200: Buy 900
update public.ff_agent_rates a set rebate_rate = 200 from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.buy_rate = 900 then 'PROOF OK: rebate 200 → Buy 900' else 'PROOF FAILED: buy ' || a.buy_rate end as rebate_up
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);

-- 3. After the backfill: no collect row breaks Buy = Payable to line − Rebate
select case when count(*) = 0 then 'PROOF OK: every collect row has Buy = Payable to line − Rebate' else 'PROOF FAILED: ' || count(*) || ' rows' end as all_rows
  from public.ff_agent_rates r
 where not public.booking_prepaid(r.ff_shipment_id)
   and r.ff_shipment_id not in (select ff_shipment_id from one)
   and r.buy_rate <> greatest(coalesce(r.line_paid_rate, 0) - r.rebate_rate, 0);
rollback;
