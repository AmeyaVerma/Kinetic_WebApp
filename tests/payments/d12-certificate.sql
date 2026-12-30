-- D12 (3674): the freight certificate at Kinetic. Never 0, never a buy.
begin;
\ir people.sql
insert into k_ select 'f', id, ref from public.ff_shipments f where tenant_id = pg_temp.co('kinetic') and deleted_at is null and booking_type = 'Import' order by created_at desc limit 1;
insert into k_ select 'b', id, booking_ref from public.bookings b where tenant_id = pg_temp.co('kinetic') and module = 'nvocc' and direction = 'Import' and not coalesce(cancelled, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) order by created_at desc limit 1;
set local session_replication_role = replica;
delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('f'); insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, buy_rate, sell_rate, saved_qty) values (pg_temp.co('kinetic'), pg_temp.id('f'), '20GP', 'USD', 777, 1000, 2);
delete from public.booking_charges where booking_id = pg_temp.id('b'); update public.bookings set freight_terms = 'Prepaid' where id = pg_temp.id('b');
set local session_replication_role = origin;
select pg_temp.be('chi');
select pg_temp.eq('Kinetic freight: the sell', (select sell_rate from public.ff_cert_freight(pg_temp.id('f'))), 1000::numeric);
select pg_temp.yes('no buy anywhere in the answer', (select to_jsonb(x)::text !~ '777' from public.ff_cert_freight(pg_temp.id('f')) x));
select pg_temp.back(); set local session_replication_role = replica; update public.ff_agent_rates set sell_rate = 0 where ff_shipment_id = pg_temp.id('f'); set local session_replication_role = origin; select pg_temp.be('chi');
select pg_temp.eq('no sell: no line, never 0', (select count(*) from public.ff_cert_freight(pg_temp.id('f'))), 0::bigint);
-- NVOCC: tests/kinetic/nvocc-certificate-db.sql (SQL 4062)
rollback;
