-- SQL 4084 (kr/159): every booking's rates in one read, the missing ones typed in one save, the buy never changed, Admins only. Rolled back.
begin;
\ir ../payments/people.sql
select pg_temp.keep('ff', s.id) from public.ff_shipments s where s.ref = 'RKSF2627000018' \gset
select pg_temp.keep('nv', b.id) from public.bookings b where b.booking_ref = 'KLNVO2627009931' \gset
set local session_replication_role = replica;
delete from public.ff_containers where ff_shipment_id = pg_temp.id('ff'); delete from public.ff_agent_rates where ff_shipment_id = pg_temp.id('ff');
update public.ff_shipments set number_of_containers = '10', size_of_container = '20GP', container_type = null, closed_at = null where id = pg_temp.id('ff');
delete from public.booking_charges where booking_id = pg_temp.id('nv'); delete from public.kl_booking_slot_costs where booking_id = pg_temp.id('nv'); delete from public.booking_rate_parts where booking_id = pg_temp.id('nv');
delete from public.incentive_payments where booking_id = pg_temp.id('nv') or ff_shipment_id = pg_temp.id('ff');
set local session_replication_role = origin;
create function pg_temp.r(k text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.rates_board() -> 'rows') x where x ->> 'id' = pg_temp.id(k)::text $$;
create function pg_temp.f(k text, rows text, ver text default null) returns text language sql as $$ select format('select public.rates_fill(%L, %L, %L, %L)', pg_temp.id(k), k = 'nv', rows, coalesce(ver, pg_temp.r(k) ->> 'ver')) $$;
create function pg_temp.go(q text) returns void language plpgsql as $$ begin execute q; end $$;

select pg_temp.be('sud', 'rks');
select pg_temp.no('select public.rates_board()', 'for Admins'); select pg_temp.no('select * from public.admin_figures_read()', 'for Admins');
select pg_temp.no('select public.admin_figure_save(''target_margin'', '''', 5)', 'for Admins'); select pg_temp.no(format('select public.rates_fill(%L, false, ''[]'', '''')', pg_temp.id('ff')), 'for Admins');
select pg_temp.no('select * from public._rates_rows(public.auth_tenant_id())', 'permission denied'); select pg_temp.no('select * from public.admin_figures', 'permission denied');

select pg_temp.be('seema', 'rks');
select pg_temp.yes('a booking without rates is in the list', r ->> 'sell' is null and r ->> 'buy' is null and (r ->> 'n')::int = 10 and r ->> 'box' like '20%' and (r ->> 'teu')::numeric = 1) from pg_temp.r('ff') r;
select pg_temp.no(pg_temp.f('ff', '[{"box":"20GP","incentive":100}]'), 'ocean freight as well');
select pg_temp.no(pg_temp.f('ff', '[{"box":"20GP","buy":-1}]'), 'less than zero');
select pg_temp.go(pg_temp.f('ff', format('[{"box":"%s","buy":1000}]', pg_temp.r('ff') ->> 'box')));
select pg_temp.yes('only the buy typed: the sell stays missing', r ->> 'sell' is null and (r ->> 'buy')::numeric = 1000) from pg_temp.r('ff') r;
select pg_temp.no(pg_temp.f('ff', format('[{"box":"%s","buy":900}]', pg_temp.r('ff') ->> 'box')), 'cannot be changed by anyone');
select pg_temp.no(pg_temp.f('ff', '[]', 'old'), 'Someone saved rates');
select pg_temp.go(pg_temp.f('ff', format('[{"box":"%s","ocean":1200,"incentive":100}]', pg_temp.r('ff') ->> 'box')));
select pg_temp.yes('final sell = ocean freight + incentive, buy untouched', (r ->> 'sell')::numeric = 1300 and (r ->> 'inc')::numeric = 100 and (r ->> 'buy')::numeric = 1000) from pg_temp.r('ff') r;
select pg_temp.go(pg_temp.f('ff', format('[{"box":"%s","ocean":1250}]', pg_temp.r('ff') ->> 'box')));
select pg_temp.yes('the sell can be changed, the incentive stays', (r ->> 'sell')::numeric = 1350 and (r ->> 'inc')::numeric = 100) from pg_temp.r('ff') r;
select pg_temp.yes('RKS reads no Kinetic booking', pg_temp.r('nv') is null);
select public.admin_figure_save('target_margin', '', 150); select pg_temp.eq('target margin', public.rates_board() ->> 'target_margin', '150.00');
select pg_temp.no('select public.admin_figure_save(''other'', '''', 1)', 'admin_figures_key_check'); select pg_temp.no('select public.admin_figure_save(''target_margin'', '''', -1)', 'less than zero');

select pg_temp.be('seema', 'kinetic');
select pg_temp.yes('each company has its own target', public.rates_board() -> 'target_margin' = 'null');
select pg_temp.no(format('select public.rates_fill(%L, false, ''[]'', '''')', pg_temp.id('ff')), 'not found');
select pg_temp.yes('NVOCC booking without rates', r ->> 'sell' is null and r ->> 'buy' is null and (r ->> 'nv')::boolean) from pg_temp.r('nv') r;
select pg_temp.go(pg_temp.f('nv', format('[{"box":"%s","ocean":900,"incentive":50,"buy":300}]', pg_temp.r('nv') ->> 'box')));
select pg_temp.yes('NVOCC: sell, incentive and slot cost saved', (r ->> 'sell')::numeric = 950 and (r ->> 'inc')::numeric = 50 and (r ->> 'buy')::numeric = 300) from pg_temp.r('nv') r;
select pg_temp.no(pg_temp.f('nv', format('[{"box":"%s","buy":299}]', pg_temp.r('nv') ->> 'box')), 'cannot be changed by anyone');
select pg_temp.go(pg_temp.f('nv', format('[{"box":"%s","ocean":800}]', pg_temp.r('nv') ->> 'box')));
select pg_temp.yes('NVOCC: the sell can be changed', (r ->> 'sell')::numeric = 850 and (r ->> 'buy')::numeric = 300) from pg_temp.r('nv') r;
select pg_temp.back();
select pg_temp.yes('one ocean freight line, for all containers', count(*) = 1 and min(amount) = 850 * public._nv_box_count(pg_temp.id('nv'))) from public.booking_charges where booking_id = pg_temp.id('nv') and type = 'sell';
rollback;
