-- Read-only proof for 0851 (run from supabase/migrations with psql). Everything is rolled back.
-- Runs as a real RKS Admin and shows the profit of 3 real RKS bookings with issued Tax Invoices, the company P&L, the bills not
-- yet matched in Zoho, and that a non-Admin and anon are refused.
begin;
\i 0850_fin_engine_rules.sql
\i 0851_fin_profit_engine.sql

-- act as a real, active RKS Admin
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' order by p.name limit 1;

-- 3 real RKS bookings: the latest three with an issued Tax Invoice
create temp table pick on commit drop as
select s.id, s.ref, min(i.invoice_date) as first_ti
  from public.ff_shipments s join public.invoices i on i.ff_shipment_id = s.id
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
   and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null
 group by s.id, s.ref order by min(i.invoice_date) desc limit 3;
select * from pick;

-- 1. Booking profit, one booking at a time (estimated beside actual)
select p.ref, r.profit_month, r.customer, r.booking_customer, r.agent, r.containers, r.teu, r.prepaid,
       r.est_revenue, r.est_cost, r.est_rebate, r.est_gp, r.revenue, r.cost, r.gp, r.proforma, r.unmatched_bills, r.unmatched_cost,
       r.paid_to_line, r.buy, r.rebate, r.fx_gain_loss
  from pick p cross join lateral public.fin_booking_profit(null, null, null, p.id) r order by p.ref;

-- 2. The lines behind the first booking: every document line and bill with that day's rate (null = no rate, left out)
select l.kind, l.doc_no, l.party, l.day, l.currency, round(l.amount, 2) as amount, l.qty, round(l.inr, 2) as inr, round(l.usd, 2) as usd, l.detail
  from public._fin_lines(array(select tenant_id from public.ff_shipments where id = (select id from pick order by ref limit 1))) l
 where l.booking_id = (select id from pick order by ref limit 1) order by l.kind, l.day, l.doc_no;

-- 3. Company P&L for the months of those bookings (per month, the period total, and all companies asked for)
select company, month, bookings, teu, revenue, cost, gp, est_gp, proforma, rebate, unmatched_cost, fx_gain_loss
  from public.fin_company_pnl('rks', (select min(first_ti) from pick), (select max(first_ti) from pick));

-- 4. Bills not yet matched in Zoho (count by reason, and the latest 5)
select reason, count(*) from public.fin_unmatched_bills('rks') group by reason order by 2 desc;
select booking_ref, vendor, bill_no, bill_date, currency, amount, amount_money, zoho_bill_no, zoho_status, reason from public.fin_unmatched_bills('rks') limit 5;

-- 5. Exchange gain/loss, open receivables and payables, the owner's figures (today)
select ref, doc_type, doc_no, currency, amount, rate_booked, rate_settled, gain_loss, no_rate
  from public.fin_fx_gain_loss('rks', current_date - 90, current_date) limit 5;
select count(*) as open_receivables, public.fin_m_sum(balance_money) as total from public.fin_open_receivables('rks', current_date);
select count(*) as open_payables, public.fin_m_sum(balance_money) as total from public.fin_open_payables('rks', current_date);
select jsonb_pretty(public.fin_owner_figures('rks', current_date)) as owner_figures;

-- 6. Refusals: a real RKS non-Admin, then no user, then the grants anon would need
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role <> 'admin' and p.status = 'Active'
   and not exists (select 1 from public.memberships a where a.user_id = m.user_id and a.role = 'admin') order by p.name limit 1;
do $$ begin perform * from public.fin_booking_profit('rks', null, null); raise notice 'PROOF FAILED: staff read profit';
exception when insufficient_privilege then raise notice 'PROOF OK, staff refused: %', sqlerrm; end $$;
do $$ begin perform * from public.fin_booking_profit(null, null, null, (select id from pick limit 1)); raise notice 'PROOF FAILED: staff read one booking';
exception when insufficient_privilege then raise notice 'PROOF OK, staff refused on one booking: %', sqlerrm; end $$;
select set_config('request.jwt.claims', '', true) as no_user;
do $$ begin perform public.fin_owner_figures('rks', current_date); raise notice 'PROOF FAILED: no user read figures';
exception when insufficient_privilege then raise notice 'PROOF OK, no user refused: %', sqlerrm; end $$;
select f as function, has_function_privilege('anon', f, 'execute') as anon_can, has_function_privilege('authenticated', f, 'execute') as signed_in_can
  from unnest(array['public.fin_booking_profit(text, date, date, uuid)', 'public.fin_company_pnl(text, date, date)', 'public.fin_unmatched_bills(text, date, date)',
                    'public.fin_owner_figures(text, date)', 'public._fin_lines(uuid[])', 'public._fin_bookings(uuid[])', 'public.fin_tenants(text)']) f;

rollback;
