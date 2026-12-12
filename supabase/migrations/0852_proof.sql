-- Read-only proof for 0852 (run from supabase/migrations with psql). Everything is rolled back.
-- Runs as a real RKS Admin over the months of 3 real RKS bookings with issued Tax Invoices and shows each Finance screen's rows.
begin;
\i 0850_fin_engine_rules.sql
\i 0851_fin_profit_engine.sql
\i 0852_fin_screens.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' order by p.name limit 1;

create temp table pick on commit drop as
select s.id, s.ref, min(i.invoice_date) as first_ti
  from public.ff_shipments s join public.invoices i on i.ff_shipment_id = s.id
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
   and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null
 group by s.id, s.ref order by min(i.invoice_date) desc limit 3;
create temp table span on commit drop as select min(first_ti) as f, max(first_ti) as t from pick;
select p.*, (select f from span) as period_from, (select t from span) as period_to from pick p;

-- Owner dashboard: profit by month
select month, bookings, teu, revenue, cost, gp, est_gp, proforma, rebate from public.fin_profit_by_month('rks', (select f from span), (select t from span));

-- Sales by customer (invoice party), service, lane, agent: the rows that hold the 3 bookings
select 'customer' as by, key, bookings, teu, revenue, gp, proforma from public.fin_sales('rks', (select f from span), (select t from span), 'customer') where booking_ids && array(select id from pick)
union all select 'service', key, bookings, teu, revenue, gp, proforma from public.fin_sales('rks', (select f from span), (select t from span), 'service') where booking_ids && array(select id from pick)
union all select 'lane', key, bookings, teu, revenue, gp, proforma from public.fin_sales('rks', (select f from span), (select t from span), 'lane') where booking_ids && array(select id from pick);

-- Customer profitability, agents, rebates, GP per TEU
select customer, bookings, teu, revenue, gp, margin_pct, overdue from public.fin_customer_profit('rks', (select f from span), (select t from span)) where booking_ids && array(select id from pick);
select agent, bookings, teu, gp, est_gp, rebate from public.fin_agent_profit('rks', (select f from span), (select t from span)) where booking_ids && array(select id from pick);
select ref, agent, line_name, container_type, containers, currency, prepaid, paid_to_line, buy, rebate from public.fin_rebates('rks', (select f from span), (select t from span)) where booking_id in (select id from pick);
select key, teu, gp, gp_per_teu from public.fin_gp_per_teu('rks', (select f from span), (select t from span), 'month');

-- Leakage and margin alerts for the 3 bookings; cash forecast and agent scorecard from today
select ref, kind, detail, amount from public.fin_leakage('rks', (select f from span), (select t from span)) where booking_id in (select id from pick);
select kind, count(*) from public.fin_leakage('rks', (select f from span), (select t from span)) group by kind order by 2 desc;
select ref, est_margin_pct, actual_margin_pct, gp, est_gp, reason from public.fin_margin_alerts('rks', (select f from span), (select t from span)) where booking_id in (select id from pick);
select week_start, inflow, outflow, net from public.fin_cash_forecast('rks', current_date);
select agent, bookings, teu, gp, rebate, soa_open, days_to_settle from public.fin_agent_scorecard('rks', (select f from span), (select t from span)) where booking_ids && array(select id from pick);

select ref, customer, sailed, days_since_sailing, has_proforma, est_gp from public.fin_unbilled_jobs('rks', current_date - 90, current_date, current_date) limit 5;

-- Refusal: a real RKS non-Admin
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role <> 'admin' and p.status = 'Active'
   and not exists (select 1 from public.memberships a where a.user_id = m.user_id and a.role = 'admin') order by p.name limit 1;
do $$
declare f text;
begin
  foreach f in array array['select 1 from public.fin_sales(''rks'', null, null, ''customer'')', 'select 1 from public.fin_customer_profit(''rks'', null, null)',
                           'select 1 from public.fin_rebates(''rks'', null, null)', 'select 1 from public.fin_cash_forecast(''rks'', current_date)',
                           'select 1 from public.fin_agent_scorecard(''rks'', null, null)', 'select 1 from public.fin_leakage(''rks'', null, null)', 'select 1 from public.fin_unbilled_jobs(''rks'', null, null, current_date)'] loop
    begin execute f; raise notice 'PROOF FAILED: staff ran %', f;
    exception when insufficient_privilege then raise notice 'PROOF OK, staff refused: %', f; end;
  end loop;
end $$;
select f as function, has_function_privilege('anon', f, 'execute') as anon_can
  from unnest(array['public.fin_sales(text, date, date, text)', 'public.fin_cash_forecast(text, date, int)', 'public._fin_party_split(text, date, date)']) f;

rollback;
