-- Read-only proof for 0850 (run from supabase/migrations with psql). Everything is rolled back.
-- Shows: the USD-line rule refuses a foreign line with no rate on an RKS invoice, and Paid to line on 3 real RKS bookings.
begin;
\i 0850_fin_engine_rules.sql

-- 1. RKS foreign-currency invoice lines already on file with no real rate (these are not touched; the rule only stops new saves)
select count(*) as rks_foreign_lines_without_rate
  from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
 where public.is_rks_tenant(i.tenant_id) and coalesce(l.currency, 'INR') <> 'INR' and coalesce(l.ex_rate, 1) <= 1;

-- 2. Try to save a USD line with no rate on a real RKS invoice: the error text is shown, nothing is saved
do $$
declare v_inv uuid;
begin
  select i.id into v_inv from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.deleted_at is null and i.locked_at is null order by i.created_at desc limit 1;
  begin
    insert into public.invoice_lines (invoice_id, tenant_id, line_no, particulars, qty, rate, currency, ex_rate)
    select v_inv, i.tenant_id, 999, 'proof line', 1, 100, 'USD', 1 from public.invoices i where i.id = v_inv;
    raise notice 'PROOF FAILED: the USD line with no rate was saved';
  exception when others then
    raise notice '% refused with: %', case when sqlerrm ilike '%exchange rate%' then 'PROOF OK,' else 'PROOF CHECK (another rule fired first),' end, sqlerrm;
  end;
end $$;

-- 3. Paid to line on 3 real RKS bookings that have agent rates (backfilled = buy + rebate, so every rebate is unchanged)
with pick as (
  select r.ff_shipment_id from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
   where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
   group by r.ff_shipment_id order by max(r.updated_at) desc limit 3)
select s.ref, r.container_type, r.currency, r.buy_rate, r.rebate_rate, r.line_paid_rate,
       r.line_paid_rate - r.buy_rate as rebate_from_paid, (r.line_paid_rate - r.buy_rate) = r.rebate_rate as same_rebate
  from pick join public.ff_agent_rates r on r.ff_shipment_id = pick.ff_shipment_id join public.ff_shipments s on s.id = r.ff_shipment_id
 order by s.ref, r.container_type;

-- 4. The sync trigger on one of those rows: change Paid to line, rebate follows; change rebate, Paid to line follows
with one as (select r.id from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id where public.is_rks_tenant(s.tenant_id) order by r.id limit 1)
update public.ff_agent_rates r set line_paid_rate = r.buy_rate + 25 from one where r.id = one.id
returning 'paid set to buy + 25' as step, r.buy_rate, r.line_paid_rate, r.rebate_rate;
with one as (select r.id from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id where public.is_rks_tenant(s.tenant_id) order by r.id limit 1)
update public.ff_agent_rates r set rebate_rate = 40 from one where r.id = one.id
returning 'rebate set to 40' as step, r.buy_rate, r.line_paid_rate, r.rebate_rate;

rollback;
