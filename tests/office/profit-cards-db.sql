-- SQL 4070: the four profit cards. Admins only; the same profit per booking as before; expenses as in the MIS report; the tax rate is typed by an Admin and every rate is kept. Nothing is kept.
begin;
\ir ../payments/people.sql
create function pg_temp.pc() returns jsonb language sql as $$ select public.profit_cards('2026-04-01', '2027-03-31') $$;

select pg_temp.be('sud', 'rks');
select pg_temp.no('select pg_temp.pc()', 'Profit is for Admins');
select pg_temp.no('select public.profit_tax_rate_set(2026, 25)', 'Profit is for Admins');
select pg_temp.no('select count(*) from public.profit_tax_rates', 'permission denied');
select pg_temp.back();
select pg_temp.be('chi', 'kinetic');
select pg_temp.no('select pg_temp.pc()', 'Profit is for Admins');
select pg_temp.back();

-- the gross profit of every booking is the one the Company report has
select pg_temp.be('capt', 'rks');
create temp table pc_ as select x.* from jsonb_to_recordset(pg_temp.pc() -> 'bookings') x(id uuid, ref text, nv boolean, sell numeric, buy numeric, sales numeric, bills numeric, freight numeric, gross numeric, complete boolean, billed boolean);
select pg_temp.yes('RKS has bookings and no NVOCC one', count(*) > 0 and not bool_or(nv)) from pc_;
select pg_temp.eq('gross as rks_booking_profit', (select count(*) from pc_ join public.rks_booking_profit() p on p.booking_id = pc_.id where p.complete is distinct from pc_.complete or p.complete and round(p.profit_inr, 2) is distinct from pc_.gross), 0::bigint);
select pg_temp.eq('only closed bookings', (select count(*) from pc_ where id not in (select id from public.ff_shipments where closed_at is not null)), 0::bigint);
select pg_temp.eq('sales less purchase is the gross', (select count(*) from pc_ where billed and abs(sales - bills - freight - gross) > 0.05), 0::bigint);
select pg_temp.eq('no tax rate yet', pg_temp.pc() -> 'tax', 'null'::jsonb);
select public.profit_tax_rate_set(2026, 25);
select public.profit_tax_rate_set(2026, 25.17);
select pg_temp.eq('the last rate typed counts', (pg_temp.pc() -> 'tax' ->> 'rate')::numeric, 25.17);
select pg_temp.eq('another year has none', public.profit_cards('2025-04-01', '2026-03-31') -> 'tax', 'null'::jsonb);
select pg_temp.no('select public.profit_tax_rate_set(2026, 61)', 'between 0 and 60');
select pg_temp.no('select public.profit_tax_rate_set(2026, null)', 'between 0 and 60');
select pg_temp.no('select public.profit_cards(''2024-01-01'', ''2026-12-31'')', 'up to a year');
select pg_temp.back();
select pg_temp.eq('both rates are kept', (select count(*) from public.profit_tax_rates where tenant_id = pg_temp.co('rks')), 2::bigint);

-- expenses: without claimable GST, a removed bill left out, only of the period and of this company
delete from public.rks_salary_lines where tenant_id = pg_temp.co('rks');
insert into public.office_expense_bills (tenant_id, month, name, base, gst_pct, gst_amt, gst_claimable, amount, removed_at) values
  (pg_temp.co('rks'), '2026-11-01', 'TEST rent', 1000, 18, 180, true, 1180, null), (pg_temp.co('rks'), '2026-11-01', 'TEST tea', 100, 5, 5, false, 105, null),
  (pg_temp.co('rks'), '2026-11-01', 'TEST removed', 999, 0, 0, true, 999, now()), (pg_temp.co('rks'), '2026-03-01', 'TEST last year', 777, 0, 0, true, 777, null), (pg_temp.co('kinetic'), '2026-11-01', 'TEST Kinetic', 555, 0, 0, true, 555, null);
select pg_temp.be('sid', 'rks');
select pg_temp.eq('expenses of the period', (select sum((e ->> 'inr')::numeric) from jsonb_array_elements(pg_temp.pc() -> 'expenses') e where e ->> 'name' like 'TEST%'), 1105::numeric);
select pg_temp.yes('November has its office expenses, October not', not (pg_temp.pc() -> 'no_office') ? '2026-11' and (pg_temp.pc() -> 'no_office') ? '2026-10');
select pg_temp.back();

-- salaries: a total only; one person paid is never shown alone
set local session_replication_role = replica;
insert into public.rks_salary_runs (id, tenant_id, month) values ('00000000-0000-4000-8000-000000004070', pg_temp.co('rks'), '2026-08'), ('00000000-0000-4000-8000-000000004071', pg_temp.co('rks'), '2026-07') on conflict do nothing;
insert into public.rks_salary_lines (tenant_id, run_id, employee_id, gross_inr, leave_deduct_inr, net_inr) values (pg_temp.co('rks'), '00000000-0000-4000-8000-000000004070', 'TEST1', 5000, 0, 5000), (pg_temp.co('rks'), '00000000-0000-4000-8000-000000004070', 'TEST2', 3000, 500, 2500), (pg_temp.co('rks'), '00000000-0000-4000-8000-000000004071', 'TEST1', 5000, 0, 5000);
set local session_replication_role = origin;
select pg_temp.be('sid', 'rks');
select pg_temp.eq('two people: one total', (select (e ->> 'inr')::numeric from jsonb_array_elements(pg_temp.pc() -> 'expenses') e where e ->> 'm' = '2026-08'), 7500::numeric);
select pg_temp.yes('one person: no figure, and it is said', (pg_temp.pc() -> 'one_paid') ? '2026-07' and not exists (select 1 from jsonb_array_elements(pg_temp.pc() -> 'expenses') e where e ->> 'm' = '2026-07'));
select pg_temp.back();
insert into public.office_expense_bills (tenant_id, month, name, base, amount) values (pg_temp.co('rks'), '2026-07-01', 'TEST rent', 1000, 1000);
select pg_temp.be('sid', 'rks');
select pg_temp.eq('one person with office expenses: together', (select jsonb_agg(e) from jsonb_array_elements(pg_temp.pc() -> 'expenses') e where e ->> 'm' = '2026-07'), '[{"m": "2026-07", "name": "Office and staff together", "inr": 6000.00, "k": "both"}]'::jsonb);
select pg_temp.back();

-- Kinetic: freight and NVOCC, its own expenses only, the sell and the slot cost of an NVOCC booking
insert into k_ select 'nv', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and not coalesce(cancelled, false) and not coalesce(voided, false) and not coalesce(is_test, false)
  and not exists (select 1 from public.booking_charges c where c.booking_id = b.id) and not exists (select 1 from public.kl_booking_slot_costs c where c.booking_id = b.id) and public._kl_nv_day(b) between '2026-04-01' and '2027-03-31' order by created_at desc limit 1;
set local session_replication_role = replica;
insert into public.booking_charges (booking_id, tenant_id, charge_name, type, amount, currency) values (pg_temp.id('nv'), pg_temp.co('kinetic'), 'OCEAN FREIGHT', 'sell', 50000, 'INR'), (pg_temp.id('nv'), pg_temp.co('kinetic'), 'THC', 'sell', 7000, 'INR'), (pg_temp.id('nv'), pg_temp.co('kinetic'), 'SLOT COST', 'buy', 30000, 'INR'), (pg_temp.id('nv'), pg_temp.co('kinetic'), 'THC', 'buy', 900, 'INR');
insert into public.booking_milestones (booking_id, tenant_id, key, completed_at) values (pg_temp.id('nv'), pg_temp.co('kinetic'), 'lc_close', now());
update public.ff_shipments set closed_at = now() where ref = 'KLF2627000006';
set local session_replication_role = origin;
select pg_temp.be('seema', 'kinetic');
select pg_temp.yes('Kinetic has both parts', bool_or((x ->> 'nv')::boolean) and bool_or(not (x ->> 'nv')::boolean)) from jsonb_array_elements(pg_temp.pc() -> 'bookings') x;
select pg_temp.eq('its sell and buy, ocean freight only', (select jsonb_build_array(x -> 'sell', x -> 'buy') from jsonb_array_elements(pg_temp.pc() -> 'bookings') x where x ->> 'id' = pg_temp.id('nv')::text), '[50000.00, 30000.00]'::jsonb);
select pg_temp.eq('its own expenses only', (select sum((e ->> 'inr')::numeric) from jsonb_array_elements(pg_temp.pc() -> 'expenses') e where e ->> 'name' like 'TEST%'), 555::numeric);
select pg_temp.eq('its own tax rate only', pg_temp.pc() -> 'tax', 'null'::jsonb);
select pg_temp.back();
rollback;
