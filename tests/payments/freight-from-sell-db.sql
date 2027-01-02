-- 4052: the ocean freight on a proforma is the booking's sell, RKS and Kinetic. On a LOCAL copy with 4052; everything rolls back.
begin;
\ir people.sql
insert into k_ select c || '_f', (select f.id from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.deleted_at is null and not coalesce(f.on_hold, false) and f.closed_at is null and f.reused_at is null and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by exists (select 1 from public.ff_containers x where x.ff_shipment_id = f.id), f.created_at desc limit 1) from unnest(array['rks', 'kinetic']) c;
insert into k_ select 'kinetic_b', b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) and cardinality(public._nv_box_nos(b.id)) = 0 order by b.created_at desc limit 1;
insert into k_ select c || '_p', (select id from public.parties where tenant_id = pg_temp.co(c) and coalesce(gstin, '') <> '' and coalesce(state, '') <> '' order by created_at limit 1) from unnest(array['rks', 'kinetic']) c;
insert into public.kyc_overrides (tenant_id, party_id, reason, granted_by, granted_by_name, expires_at) select pg_temp.co(split_part(k.name, '_', 1)), k.id, 'Test', (select id from people_ where who = 'sid'), 'Test', now() + interval '1 day' from k_ k where k.name in ('rks_p', 'kinetic_p');
delete from public.ff_containers where ff_shipment_id in (select id from k_ where name in ('rks_f', 'kinetic_f'));
do $n$ begin if exists (select 1 from k_ where id is null) then raise exception 'FAIL no booking to test on: %', (select string_agg(name, ', ') from k_ where id is null); end if; end $n$;
update public.ff_shipments set number_of_containers = '3', size_of_container = '20', container_type = 'GP' where id in (select id from k_ where name in ('rks_f', 'kinetic_f'));
update public.bookings set container_qty = 3 where id = pg_temp.id('kinetic_b');
delete from public.ff_agent_rates where ff_shipment_id in (select id from k_); delete from public.booking_charges where booking_id in (select id from k_);
create temp table bx as select k.name, x.* from k_ k cross join lateral public.rks_booking_box_types(k.id) x where k.name in ('rks_f', 'kinetic_f'); grant all on bx to public;
create or replace function pg_temp.mk(c text, bk text, q numeric, rate numeric, cur text default 'USD', disc numeric default 0, t text default 'freight', item text default 'OCEAN FREIGHT CHARGES', old uuid default null) returns uuid language plpgsql as $$ begin
  return public.save_invoice(jsonb_strip_nulls(jsonb_build_object('id', old, 'doc_type', 'sales', 'booking_id', case when bk = 'b' then pg_temp.id(c || '_b') end, 'ff_shipment_id', case when bk = 'f' then pg_temp.id(c || '_f') end, 'party_id', pg_temp.id(c || '_p'), 'invoice_date', current_date, 'currency', 'INR', 'exchange_rate', 84, 'bill_type', t,
    'lines', jsonb_build_array(jsonb_build_object('particulars', item, 'item_id', (select i.id from public.invoice_items i where i.tenant_id = public.auth_tenant_id() and upper(i.name) = upper(item) order by i.active desc limit 1), 'qty', q, 'rate', rate, 'currency', cur, 'ex_rate', case when cur = 'INR' then 1 else 84 end, 'discount', disc, 'gst_rate', case when item ~* 'freight' then 5 else 18 end))))); end $$;
create or replace function pg_temp.sell(p numeric) returns text language sql security definer as $$ select set_config('app.buy_unlock', '1', true); delete from public.ff_agent_rates where ff_shipment_id in (select id from k_);
  insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate) select pg_temp.co(split_part(b.name, '_', 1)), pg_temp.id(b.name), b.size_type, 'USD', p, 11 from bx b; select set_config('app.buy_unlock', '', true) $$;
do $t$ declare c text; w text; v uuid; begin
  foreach c in array array['rks', 'kinetic'] loop
    perform pg_temp.back(); perform set_config('app.buy_unlock', '1', true); delete from public.ff_agent_rates where ff_shipment_id in (select id from k_); perform set_config('app.buy_unlock', '', true);
    foreach w in array array['sid', 'sud', 'chi'] loop
      perform pg_temp.be(w, c); perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 3, 950)', c), 'sell is not entered on this booking');
    end loop;
    perform pg_temp.mk(c, 'f', 1, 8450, 'INR', 0, 'local', 'DOCUMENTATION'); -- a local invoice waits for nothing
    perform pg_temp.back(); perform pg_temp.sell(950);
    foreach w in array array['sid', 'sud', 'chi'] loop
      perform pg_temp.be(w, c);
      perform pg_temp.eq(c || ' ' || w || ' gets the sell and no buy', public.booking_freight_sell(pg_temp.id(c || '_f')) #- '{lines,0,type}', '{"lines": [{"qty": 3, "upto": false, "currency": "USD", "rate": 950}], "missing": null}'::jsonb);
      perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 3, 900)', c), 'It cannot be changed'); perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 2, 950)', c), '3 x USD 950');
      perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 3, 950, ''INR'')', c), 'It cannot be changed'); perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 3, 950, ''USD'', 10)', c), 'no discount');
      perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 3, 900, ''USD'', 0, ''local'')', c), 'It cannot be changed'); -- filed as local: still the sell
      perform pg_temp.no(format('select pg_temp.mk(%L, ''f'', 1, 900, ''USD'', 0, ''freight'', ''DOCUMENTATION'')', c), 'It cannot be changed'); -- a freight invoice without it
    end loop;
    perform pg_temp.be('dha', c); perform pg_temp.yes(c || ' Dhananjay gets nothing', public.booking_freight_sell(pg_temp.id(c || '_f')) is null);
    perform pg_temp.be('sud', c); v := pg_temp.mk(c, 'f', 3, 950); perform pg_temp.yes(c || ' the sell is saved', v is not null);
    -- an Admin changes the sell: the draft cannot go for approval until it is taken over
    perform pg_temp.back(); perform pg_temp.sell(975); perform pg_temp.be('sud', c);
    perform pg_temp.no(format('select public.rks_invoice_approval_send(%L, ''Proforma'', null)', v), 'cannot be changed on the invoice');
    perform pg_temp.mk(c, 'f', 3, 975, 'USD', 0, 'freight', 'OCEAN FREIGHT CHARGES', v); perform pg_temp.yes(c || ' sent', public.rks_invoice_approval_send(v, 'Proforma', null) is not null);
  end loop;
  perform pg_temp.be('sid', 'rks'); perform pg_temp.yes('another company''s booking gives nothing', public.booking_freight_sell(pg_temp.id('kinetic_f')) is null and public.booking_freight_sell(null, pg_temp.id('kinetic_b')) is null);
  -- NVOCC: the ocean freight sell line of the booking, per container
  perform pg_temp.be('sud'); perform pg_temp.no('select pg_temp.mk(''kinetic'', ''b'', 3, 950)', 'sell is not entered');
  perform pg_temp.back(); insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, currency) values (pg_temp.co('kinetic'), pg_temp.id('kinetic_b'), 'Ocean Freight', 'sell', 2850, 'USD'), (pg_temp.co('kinetic'), pg_temp.id('kinetic_b'), 'Ocean Freight', 'buy', 100, 'USD'), (pg_temp.co('kinetic'), pg_temp.id('kinetic_b'), 'THC', 'sell', 500, 'INR');
  perform pg_temp.be('sud'); perform pg_temp.eq('per container', public.booking_freight_sell(null, pg_temp.id('kinetic_b')) -> 'lines', '[{"qty": 3, "rate": 950.00, "type": null, "upto": true, "currency": "USD"}]'::jsonb);
  perform pg_temp.no('select pg_temp.mk(''kinetic'', ''b'', 4, 950)', 'cannot be changed'); perform pg_temp.no('select pg_temp.mk(''kinetic'', ''b'', 1.5, 950)', 'cannot be changed'); perform pg_temp.no('select pg_temp.mk(''kinetic'', ''b'', 3, 900)', 'cannot be changed');
  perform pg_temp.yes('one customer''s two containers', pg_temp.mk('kinetic', 'b', 2, 950) is not null);
  -- 4054: the sell is typed per container, the total follows the containers
  perform pg_temp.back(); update public.booking_charges set per_box = 700 where booking_id = pg_temp.id('kinetic_b') and type = 'sell' and currency = 'USD';
  perform pg_temp.eq('700 a container, 3 containers', (select amount from public.booking_charges where booking_id = pg_temp.id('kinetic_b') and type = 'sell' and currency = 'USD'), 2100.00);
  update public.bookings set container_qty = 4 where id = pg_temp.id('kinetic_b');
  perform pg_temp.eq('a fourth container', (select amount from public.booking_charges where booking_id = pg_temp.id('kinetic_b') and type = 'sell' and currency = 'USD'), 2800.00);
  perform pg_temp.eq('the other lines stay', (select sum(amount) from public.booking_charges where booking_id = pg_temp.id('kinetic_b') and per_box is null), 600.00);
  perform pg_temp.eq('on the invoice', public._freight_sell(null, pg_temp.id('kinetic_b')) -> 'lines', '[{"qty": 4, "rate": 700, "type": null, "upto": true, "currency": "USD"}]'::jsonb);
  update public.bookings set container_qty = 3 where id = pg_temp.id('kinetic_b');
  update public.booking_charges set amount = 1000 where booking_id = pg_temp.id('kinetic_b') and type = 'sell' and currency = 'USD';
  perform pg_temp.eq('uneven: one amount', public._freight_sell(null, pg_temp.id('kinetic_b')) -> 'lines', '[{"qty": 1, "rate": 1000, "type": null, "upto": false, "currency": "USD"}]'::jsonb);
end $t$;
rollback;
