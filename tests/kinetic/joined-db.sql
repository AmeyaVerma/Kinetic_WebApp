-- What the packages of round two need from each other (3730 to 3739), on a LOCAL copy with every migration; rolled back.
--   psql -h /var/run/postgresql -d <copy> -f tests/kinetic/joined-db.sql
\ir money-db/head.sql
create or replace function pg_temp.pr(b text) returns text language sql security definer as $$ select cost::text || ' ' || profit::text || ' ' || missing::text from public._kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g(b)) $$;
create or replace function pg_temp.parts(b text) returns text language sql security definer as $$ select string_agg(z.part || ' ' || round(z.inr), ', ' order by z.part) from (select x ->> 'part' part, sum((x ->> 'inr')::numeric) inr from public._kl_nv_book_all('346b813c-572d-487a-ba55-e800f04753fd', pg_temp.g(b)) p, jsonb_array_elements(p.parts) x where x ->> 'side' = 'cost' group by 1) z $$;
select pg_temp.sw('nv_profit', true), pg_temp.sw('rates_missing', true);

\echo == the names of the cost types (3660) in the profit rule
select pg_temp.pg(); set local session_replication_role = replica;
select pg_temp.is('import before', pg_temp.pr('m1'), '67200.00 45800.00 {}');
update public.sales_purchase_docs set kind = 'slot' where id = '00000000-0000-4000-8000-0000000003f2';
select pg_temp.is('a slot invoice under its new name: the same', pg_temp.pr('m1'), '67200.00 45800.00 {}');
update public.sales_purchase_docs set kind = 'terminal' where id = '00000000-0000-4000-8000-0000000003f1';
select pg_temp.is('export with a terminal invoice under its new name: the same', pg_temp.pr('x1'), '113800.00 142600.00 {}');
insert into public.sales_purchase_docs (id, tenant_id, booking_id, path, file_name, vendor, vendor_invoice_no, confirmed_at, kind, inv_date, inv_currency, inv_taxable, inv_gst, inv_total, uploaded_by, uploaded_by_name)
  select ('00000000-0000-4000-8000-00000000050' || n)::uuid, tenant_id, booking_id, 't/tj-' || n, k || '.pdf', 'Sample ' || k, 'J/' || n, now(), k, '2031-03-15', 'INR', a, 0, a, uploaded_by, 'Test' from public.sales_purchase_docs, (values (1, 'haulage', 12500), (2, 'depot', 900), (3, 'repair', 700), (4, 'other', 400)) v(n, k, a) where id = '00000000-0000-4000-8000-0000000003f2';
-- the haulage invoice takes the place of the 12,000 typed; depot, repair and other come on top: 67,200 + 500 + 900 + 700 + 400 = 69,700
select pg_temp.is('every type counts once and under its own name', pg_temp.parts('m1'), 'agent 3200, depot 900, haulage 12500, other 400, repair 700, slot 45000, terminal 7000');
select pg_temp.is('and the sum', pg_temp.pr('m1'), '69700.00 43300.00 {}');
delete from public.sales_purchase_docs where path like 't/tj-%';

\echo == a bill split over several bookings (3661)
insert into public.kl_port_invoices (id, tenant_id, vendor, invoice_no, inv_date, currency, taxable, gst, total, our_taxable, our_gst, our_total, split_method, cost_type) values
  ('00000000-0000-4000-8000-000000000511', '346b813c-572d-487a-ba55-e800f04753fd', 'Sample Hauliers', 'SH/9', '2031-03-15', 'INR', 13000, 0, 13000, 13000, 0, 13000, 'equal', 'haulage');
insert into public.kl_port_invoice_lines (tenant_id, port_invoice_id, sort, container_no, amount, booking_id) values ('346b813c-572d-487a-ba55-e800f04753fd', '00000000-0000-4000-8000-000000000511', 1, 'TESU3333333', 13000, pg_temp.g('m1'));
select pg_temp.is('split haulage takes the place of the haulage typed', pg_temp.parts('m1'), 'agent 3200, haulage 13000, slot 45000, terminal 7000');
select pg_temp.is('port charges stay port charges', pg_temp.parts('x1'), 'agent 4800, port 3000, repair 6000, slot 80000, terminal 20000');

\echo == slot cost: one rule for the profit, the card and the weekly check
update public.kl_port_invoices set cost_type = 'slot' where id = '00000000-0000-4000-8000-000000000511';
delete from public.kl_booking_slot_costs where booking_id = pg_temp.g('m1'); delete from public.sales_purchase_docs where id = '00000000-0000-4000-8000-0000000003f2';
select pg_temp.is('a split slot bill is a slot cost', (pg_temp.pr('m1') like '%Slot cost%')::text || ' ' || _kl_slot_cost_in(pg_temp.g('m1'))::text, 'false true');
select pg_temp.me('sid');
select pg_temp.is('the card does not ask for it', (select coalesce(bool_or('Slot cost' = any(missing)), false)::text from rks_rates_missing() where booking_id = pg_temp.g('m1')), 'false');
select pg_temp.pg(); update public.kl_port_invoices set removed_at = now() where id = '00000000-0000-4000-8000-000000000511';
select pg_temp.me('sid');
select pg_temp.is('bill taken off: it asks again', (select bool_or('Slot cost' = any(missing))::text from rks_rates_missing() where booking_id = pg_temp.g('m1')), 'true');

select pg_temp.shut(); select pg_temp.me('sid');
\echo == the list of NVOCC bookings shows the profit of Finance (3732)
select pg_temp.is('the same as booking by booking', (select count(*)::text from kl_booking_profits() l join lateral kl_booking_profit(l.booking_id) b on true where l.profit is distinct from b.profit or l.missing is distinct from b.missing), '0');
select pg_temp.is('the same as the Company report', (select count(*)::text from kl_booking_profits() l join jsonb_array_elements(md_company_report() -> 'profit') p on p ->> 'ff' = l.booking_id::text where cardinality(l.missing) = 0 and round(l.profit) is distinct from round((p ->> 'profit')::numeric)), '0');
select pg_temp.is('it holds the export', (select profit::text from kl_booking_profits() where booking_id = pg_temp.g('x1')), '142600.00');
select pg_temp.is('nothing is a number while a cost is missing', (select count(*)::text from kl_booking_profits() where profit is not null and cardinality(missing) > 0), '0');
select pg_temp.t('chi', 'the profits', 'select count(*)::text from kl_booking_profits()', 'Profit is for Admins'), pg_temp.t('sud', 'the profits', 'select count(*)::text from kl_booking_profits()', 'Profit is for Admins'), pg_temp.t('dha', 'the profits', 'select count(*)::text from kl_booking_profits()', 'Profit is for Admins');
select pg_temp.rks('sid'); select pg_temp.is('RKS gets none', (select count(*)::text from kl_booking_profits()), '0');
select pg_temp.sw('nv_profit', false); select pg_temp.me('sid'); select pg_temp.is('switched off: none', (select count(*)::text from kl_booking_profits()), '0'); select pg_temp.sw('nv_profit', true);

\echo == agents not settled: the screens, the weekly check and the morning summary say the same (3730)
select pg_temp.pg(); set local session_replication_role = replica;
insert into public.agents (id, tenant_id, name, status) values ('00000000-0000-4000-8000-0000000005a1', '346b813c-572d-487a-ba55-e800f04753fd', 'Test Agency No Paper', 'Active');
update public.bookings set pod_agent_id = '00000000-0000-4000-8000-0000000005a1', booking_date = (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '10 days')::date where id = pg_temp.g('x1');
create temp table u1 as select * from public._kl_agents_unsettled('346b813c-572d-487a-ba55-e800f04753fd'); grant all on u1 to public;
select pg_temp.is('the agent without an agreement is there', (select state from u1 where agent_id = '00000000-0000-4000-8000-0000000005a1'), 'no agreement');
select pg_temp.is('morning summary says it in words', (select what like '%it had bookings but no agreement%' from public._kl_mng_accounts('346b813c-572d-487a-ba55-e800f04753fd', current_date) where item = '00000000-0000-4000-8000-0000000005a1')::text, 'true');
select pg_temp.me('sid');
select pg_temp.is('the same list for an Admin', (select count(*)::text from (select * from kl_agents_unsettled() except select * from u1) x), '0');
select pg_temp.is('and nothing more', (select count(*)::text from (select * from u1 except select * from kl_agents_unsettled()) x), '0');

\echo == who took a container off a booking (3669) is named in its history (3690)
select pg_temp.pg(); set local session_replication_role = origin;
create temp table bx as select bc.id, bc.booking_id from public.booking_containers bc join public.bookings b on b.id = bc.booking_id where b.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and bc.released_at is null limit 1; grant all on bx to public;
select set_config('request.jwt.claims', '{"sub":"8b16fab2-7df4-442e-adf7-4275c75bc2cd","role":"authenticated"}', true) is not null;
update public.booking_containers set released_at = now(), release_reason = 'removed_from_booking' where id = (select id from bx);
select pg_temp.me('chi');
select pg_temp.is('named', (select (who <> 'Not recorded')::text || ' ' || after from kl_booking_history((select booking_id from bx)) where what like '% taken off' order by at desc limit 1), 'true removed from the booking');
rollback;
