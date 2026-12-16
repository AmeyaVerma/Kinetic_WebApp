-- Read-only proof for 1243 (run from supabase/migrations with psql, after 1164). Everything is rolled back.
begin;
\i 1243_agent_rates_buy_from_rebate.sql

-- 1. The rebate every reader uses is the typed one, whatever Buy and Payable to line are
select case when public.agent_rate_rebate(900, 1000, 50) = 50 and public.agent_rate_rebate(1000, 900, 30) = 30
             and public.agent_rate_rebate(900, null, 40) = 40 and public.agent_rate_rebate(900, 1000, null) = 0
            then 'PROOF OK: rebate as typed' else 'PROOF FAILED: rebate rule' end as rule_check;

-- 2. The trigger is gone
select case when not exists (select 1 from pg_trigger where tgrelid = 'public.ff_agent_rates'::regclass and tgname = 'ff_agent_rates_line_paid')
            then 'PROOF OK: nothing is worked out on save' else 'PROOF FAILED: trigger still there' end as trigger_check;

-- 3. One real RKS rate row keeps every figure as typed, a mismatching Buy included (changed inside this transaction only)
create temp table one on commit drop as
select r.ff_shipment_id, r.container_type from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
 where public.is_rks_tenant(s.tenant_id) order by r.updated_at desc limit 1;
update public.ff_agent_rates a set buy_rate = 960, line_paid_rate = 1000, rebate_rate = 50
  from one o where a.ff_shipment_id = o.ff_shipment_id and a.container_type = o.container_type;
select case when a.buy_rate = 960 and a.line_paid_rate = 1000 and a.rebate_rate = 50
            then 'PROOF OK: Buy 960, Payable to line 1000, Rebate 50 all kept as typed (the screen flags Buy should be 950)'
            else 'PROOF FAILED: ' || a.buy_rate || ' / ' || a.line_paid_rate || ' / ' || a.rebate_rate end as typed_check
  from public.ff_agent_rates a join one o using (ff_shipment_id, container_type);

-- 4. Saved collect rows today whose Buy is not Payable to line − Rebate (the screens will flag these; nothing is changed)
select s.ref, r.container_type, r.currency, r.buy_rate, r.line_paid_rate, r.rebate_rate, r.line_paid_rate - r.rebate_rate as expected_buy
  from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
 where not public.booking_prepaid(r.ff_shipment_id) and r.line_paid_rate is not null
   and r.ff_shipment_id not in (select ff_shipment_id from one)
   and abs(r.buy_rate - (r.line_paid_rate - r.rebate_rate)) >= 0.005
 order by s.ref;
rollback;
