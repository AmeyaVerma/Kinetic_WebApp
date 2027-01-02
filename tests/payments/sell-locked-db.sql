-- 4099: the ocean freight of a Tax Invoice is the final sell, and that sell is locked afterwards, RKS and Kinetic. On a LOCAL copy with 4099; everything rolls back.
begin;
\ir people.sql
insert into k_ select c || '_f', (select f.id from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.deleted_at is null and not coalesce(f.on_hold, false) and f.closed_at is null and f.reused_at is null and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by exists (select 1 from public.ff_containers x where x.ff_shipment_id = f.id), f.created_at desc limit 1) from unnest(array['rks', 'kinetic']) c;
insert into k_ select 'kinetic_b', b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) and cardinality(public._nv_box_nos(b.id)) = 0 order by b.created_at desc limit 1;
insert into k_ select c || '_p', (select id from public.parties p where tenant_id = pg_temp.co(c) and not exists (select 1 from public.invoices i where i.party_id = p.id) and coalesce(gstin, '') <> '' and coalesce(state, '') <> '' order by created_at limit 1) from unnest(array['rks', 'kinetic']) c;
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
-- the papers and the payment are not what is tested here: nothing is missing, and the three approvals are in
do $n$ declare r record; begin
  for r in select p.proname n, pg_get_function_arguments(p.oid) a, pg_get_function_result(p.oid) t from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('_ff_docs_missing', '_kl_tax_docs', '_rks_pay_missing', '_tds_letter_pending', '_tds_scan_on') loop
    execute format('create or replace function public.%I(%s) returns %s language sql stable security definer as $q$ select %s $q$', r.n, r.a, r.t, case r.t when 'jsonb' then '''{"missing": []}''::jsonb' when 'boolean' then 'false' else '''{}''::text[]' end);
  end loop; end $n$;
create or replace function pg_temp.yes_all(i uuid) returns void language sql security definer as $$ insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, decided_by, decided_by_name) select a.id, a.tenant_id, n, 'Approved', (select id from people_ where who = 'sid'), 'Test' from public.rks_invoice_approvals a, generate_series(1, 3) n where a.invoice_id = i and n <> all (a.skip_steps) on conflict do nothing;
  update public.rks_invoice_approvals set status = 'Approved', closed_at = now() where id = (select a.id from public.rks_invoice_approvals a where a.invoice_id = i order by a.sent_at desc, a.id limit 1) $$;
create or replace function pg_temp.st(i uuid) returns text language sql security definer as $$ select string_agg(status, ',' order by sent_at) from public.rks_invoice_approvals where invoice_id = i $$;
create or replace function pg_temp.rows(c text, p numeric, inc numeric default 0) returns jsonb language sql security definer as $$ select jsonb_agg(jsonb_build_object('container_type', b.size_type, 'currency', 'USD', 'sell_rate', p, 'buy_rate', 11, 'rebate_rate', 0, 'incentive_rate', inc)) from bx b where b.name = c || '_f' $$;
create or replace function pg_temp.ver(c text) returns text language sql security definer as $$ select max(updated_at)::text from public.ff_agent_rates where ff_shipment_id = pg_temp.id(c || '_f') $$;
create or replace function pg_temp.save(c text, p numeric, inc numeric default 0) returns boolean language plpgsql as $$ begin perform public.save_agent_rates(pg_temp.id(c || '_f'), pg_temp.rows(c, p, inc), pg_temp.ver(c)); return true; end $$;
do $t$ declare c text; w text; v uuid; n uuid; begin
  foreach c in array array['rks', 'kinetic'] loop
    perform pg_temp.back(); perform pg_temp.sell(950); perform pg_temp.be('sud', c); v := pg_temp.mk(c, 'f', 3, 950);
    perform public.rks_invoice_approval_send(v, 'Proforma', null);
    perform pg_temp.be('sid', c); perform pg_temp.yes(c || ' the split changes, the sell does not', pg_temp.save(c, 950, 50)); perform pg_temp.eq(c || ' still waiting', pg_temp.st(v), 'Waiting');
    perform pg_temp.yes(c || ' an Admin may change the sell before the Tax Invoice', pg_temp.save(c, 975)); perform pg_temp.eq(c || ' the waiting proforma comes back', pg_temp.st(v), 'Changed');
    perform pg_temp.yes(c || ' and back', pg_temp.save(c, 950)); perform pg_temp.be('sud', c); perform public.rks_invoice_approval_send(v, 'Proforma', null); perform pg_temp.yes_all(v);
    perform pg_temp.be('sid', c); perform pg_temp.save(c, 940); perform pg_temp.eq(c || ' an approved one too', right(pg_temp.st(v), 7), 'Changed');
    -- even with the approval there is no Tax Invoice at another rate
    perform pg_temp.yes_all(v); perform pg_temp.be('sid', c);
    perform pg_temp.no(format('select public.create_tax_invoice(%L)', v), 'The ocean freight is the sell on the booking: 3 x USD 940');
    perform pg_temp.save(c, 950); perform pg_temp.yes_all(v); perform pg_temp.be('sid', c);
    perform pg_temp.eq(c || ' nothing is locked before it', public.sell_lock(pg_temp.id(c || '_f')), '[]'::jsonb);
    perform public.create_tax_invoice(v);
    perform pg_temp.eq(c || ' the lock on the card', public.sell_lock(pg_temp.id(c || '_f')) #- '{0,invoice}', '[{"rate": 950.00, "currency": "USD"}]'::jsonb);
    foreach w in array array['sid', 'capt', 'seema'] loop perform pg_temp.be(w, c);
      perform pg_temp.no(format('select pg_temp.save(%L, 975)', c), 'The final sell is locked at USD 950 per container: Tax Invoice'); perform pg_temp.no(format('select pg_temp.save(%L, 950.01)', c), 'locked'); perform pg_temp.no(format('select pg_temp.save(%L, 0)', c), 'locked');
      perform pg_temp.no(format('select public.save_agent_rates(%L, ''[]'', %L)', pg_temp.id(c || '_f'), pg_temp.ver(c)), 'cannot be taken off'); -- the buy's own lock speaks first
    end loop;
    perform pg_temp.be('sid', c); perform pg_temp.yes(c || ' the split still changes', pg_temp.save(c, 950, 25));
    perform pg_temp.be('sud', c); perform pg_temp.eq(c || ' staff get no lock list', public.sell_lock(pg_temp.id(c || '_f')), '[]'::jsonb);
    perform pg_temp.back(); perform pg_temp.no(format('update public.ff_agent_rates set sell_rate = 1 where ff_shipment_id = %L', pg_temp.id(c || '_f')), 'locked');
    perform pg_temp.no(format('update public.ff_agent_rates set buy_rate = 0, sell_rate = 1 where ff_shipment_id = %L', pg_temp.id(c || '_f')), 'cannot be changed');
    -- a booking whose saved sell is not the invoice's: it can be put right, and then it holds
    perform set_config('app.sell_unlock', '1', true); update public.ff_agent_rates set sell_rate = 900 where ff_shipment_id = pg_temp.id(c || '_f'); perform set_config('app.sell_unlock', '', true);
    perform pg_temp.be('sid', c); perform pg_temp.yes(c || ' a slip is put right', pg_temp.save(c, 950)); perform pg_temp.no(format('select pg_temp.save(%L, 900)', c), 'locked');
    -- credited in full: free again
    perform pg_temp.back(); perform set_config('request.jwt.claims', '', true); insert into public.invoices (tenant_id, series, type, doc_kind, status, ff_shipment_id, party_id, party_name, currency, fx_rate, subtotal, tax_total, grand_total, total_inr, invoice_date, made_in_erp, erp_ref, invoice_no, against_invoice_id, locked_at)
      select tenant_id, 'T', 'AR', 'Credit Note', 'Approved', ff_shipment_id, party_id, party_name, currency, fx_rate, subtotal, tax_total, grand_total, total_inr, invoice_date, true, 'T-CN-' || c, 'T-CN-' || c, id, now() from public.invoices where id = v returning id into n;
    perform pg_temp.be('sid', c); perform pg_temp.yes(c || ' credited in full, the sell changes', pg_temp.save(c, 975));
  end loop;
  perform pg_temp.be('sid', 'rks'); perform pg_temp.eq('another company''s booking', public.sell_lock(pg_temp.id('kinetic_f')), '[]'::jsonb);
  -- NVOCC: one final sell per container, billed to two customers
  perform pg_temp.back(); insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, per_box, currency) values (pg_temp.co('kinetic'), pg_temp.id('kinetic_b'), 'OCEAN FREIGHT CHARGES', 'sell', 2850, 950, 'USD'), (pg_temp.co('kinetic'), pg_temp.id('kinetic_b'), 'DOCUMENTATION', 'sell', 500, null, 'INR');
  perform pg_temp.be('sud'); v := pg_temp.mk('kinetic', 'b', 2, 950); perform public.rks_invoice_approval_send(v, 'Proforma', null); perform pg_temp.yes_all(v);
  perform pg_temp.be('sid'); update public.booking_charges set per_box = 960 where booking_id = pg_temp.id('kinetic_b') and per_box = 950; perform pg_temp.eq('NVOCC the approved proforma comes back', pg_temp.st(v), 'Changed');
  perform pg_temp.yes_all(v); perform pg_temp.be('sid'); perform pg_temp.no(format('select public.create_tax_invoice(%L)', v), '960');
  update public.booking_charges set per_box = 950 where booking_id = pg_temp.id('kinetic_b') and per_box = 960; perform pg_temp.yes_all(v); perform pg_temp.be('sid'); perform public.create_tax_invoice(v);
  foreach w in array array['sid', 'capt', 'seema'] loop perform pg_temp.be(w);
    perform pg_temp.no('update public.booking_charges set per_box = 975 where booking_id = pg_temp.id(''kinetic_b'') and per_box = 950', 'locked at USD 950'); perform pg_temp.no('update public.booking_charges set amount = 1 where booking_id = pg_temp.id(''kinetic_b'') and per_box = 950', 'locked');
    perform pg_temp.no('update public.booking_charges set currency = ''INR'' where booking_id = pg_temp.id(''kinetic_b'') and per_box = 950', 'locked'); perform pg_temp.no('update public.booking_charges set charge_name = ''DOCUMENTATION'' where booking_id = pg_temp.id(''kinetic_b'') and per_box = 950', 'locked');
    perform pg_temp.no('insert into public.booking_charges (tenant_id, booking_id, charge_name, type, amount, per_box, currency) values (pg_temp.co(''kinetic''), pg_temp.id(''kinetic_b''), ''SEA FREIGHT'', ''sell'', 30, 10, ''USD'')', 'locked');
  end loop;
  perform pg_temp.be('sid'); update public.booking_charges set amount = 700 where booking_id = pg_temp.id('kinetic_b') and charge_name = 'DOCUMENTATION';
  perform pg_temp.back(); update public.bookings set container_qty = 4 where id = pg_temp.id('kinetic_b');
  perform pg_temp.eq('more containers, the same rate', (select array[per_box, amount] from public.booking_charges where booking_id = pg_temp.id('kinetic_b') and per_box is not null), array[950.00, 3800.00]);
  perform pg_temp.no('delete from public.booking_charges where booking_id = pg_temp.id(''kinetic_b'') and per_box = 950', '');
end $t$;
rollback;
