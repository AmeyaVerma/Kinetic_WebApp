-- CRO, seals, fleet and repairs (4036) on a throwaway copy. Everything rolls back.   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/cro-fleet-db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.db() returns void language sql as $$ select set_config('role', 'postgres', true) $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
create function pg_temp.no(p_what text, p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike p_like then raise notice 'ok   %', p_what; return; end if;
    raise exception 'FAILED %: refused with "%"', p_what, sqlerrm; end;
  raise exception 'FAILED %: was allowed', p_what; end $$;
grant execute on all functions in schema pg_temp to authenticated;
do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  d1 uuid; bk uuid; box uuid; ff uuid; fc uuid; t date := (now() at time zone 'Asia/Kolkata')::date; ins text; n int;
begin
  select id into d1 from public.empty_depots where tenant_id = kin and merged_into is null and coalesce(status, '') <> 'Inactive' order by name limit 1;
  select id into bk from public.bookings where tenant_id = kin and direction = 'Export' and module = 'nvocc' and coalesce(hazmat_status, '') <> 'Haz' and not coalesce(cancelled, false) and coalesce(cargo_class, '') not in ('Reefer', 'Oversize') order by created_at limit 1;
  set constraints all immediate;
  perform set_config('session_replication_role', 'replica', true);
  update public.bookings set depot_id = d1, container_qty = 3 where id = bk; delete from public.cro_documents where booking_id = bk; delete from public.container_activity_marks where booking_id = bk; delete from public.booking_containers where booking_id = bk; delete from public.kl_seal_entries where depot_id = d1;
  perform set_config('session_replication_role', 'origin', true);
  ins := format('insert into public.cro_documents (tenant_id, booking_id, status, issued_at, qty, depot_id, size_group, valid_until) values (%L, %L, ''Issued'', now(), %%s, %L, ''20GP'', %%L)', kin, bk, d1);
  -- seals against the containers of the CRO
  perform pg_temp.eq('a depot not counted yet is free', coalesce(public._kl_seal_short(kin, bk, d1, '20GP', 50), 'free'), 'free');
  insert into public.kl_seal_entries (tenant_id, depot_id, kind, qty, on_date) values (kin, d1, 'count', 2, t);
  perform pg_temp.no('3 containers, 2 seals', format(ins, 3, t + 5), 'Only 2 seals of ours at % for 3 containers%');
  perform pg_temp.no('a typed CRO date, 3 booked, 2 seals', format('insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (%L, %L, ''cro_issued'', ''TSTU1234567'', now())', kin, bk), 'Only 2 seals%');
  perform pg_temp.no('valid for years', format(ins, 1, t + 800), 'The CRO would be valid till%Check the year%');
  execute format(ins, 2, t + 5); raise notice 'ok   2 containers, 2 seals: issued';
  -- one container already picked up took its seal along
  select id into box from public.containers where tenant_id = kin and public.kl_size_group(size, container_type) = '20GP' and not exists (select 1 from public.booking_containers y where y.container_id = containers.id) order by container_no limit 1;
  perform set_config('session_replication_role', 'replica', true);
  delete from public.cro_documents where booking_id = bk;
  insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, picked_at) values (kin, bk, box, '20GP', now() - interval '3 days');
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('3 on the CRO, 1 already out, 2 seals', coalesce(public._kl_seal_short(kin, bk, d1, '20GP', 3), 'free'), 'free');
  perform pg_temp.eq('4 on the CRO, 1 already out, 2 seals', left(public._kl_seal_short(kin, bk, d1, '20GP', 4), 12), 'Only 2 seals');
  -- a container that left another depot, on that depot's CRO, took no seal of this one
  perform set_config('session_replication_role', 'replica', true);
  insert into public.cro_documents (tenant_id, booking_id, status, issued_at, qty, depot_id, size_group, valid_until) values (kin, bk, 'Issued', now(), 1, (select id from public.empty_depots where tenant_id = kin and merged_into is null and id <> d1 order by name limit 1), '20GP', t + 5) returning id into fc;
  update public.booking_containers set cro_id = fc where booking_id = bk; perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('3 on the CRO, 1 out of another depot, 2 seals', left(public._kl_seal_short(kin, bk, d1, '20GP', 3), 12), 'Only 2 seals');
  -- one port is one row however it is written
  perform pg_temp.eq('port names', (select string_agg(public._kl_one_port(x), '|') from unnest(array['Jawaharlal Nehru (Nhava Sheva)', 'Jebel Ali (AEJEA)', 'jebel  ali', 'ICD TUMB', '(AEJEA)', '—']) x), 'NHAVA SHEVA|JEBEL ALI|JEBEL ALI|ICD TUMB|(AEJEA)|—');
  perform set_config('session_replication_role', 'replica', true);
  update public.containers set current_port = 'Nhava Sheva (INNSA)', port = 'Nhava Sheva (INNSA)' where id in (select id from public.containers where tenant_id = kin and current_port = 'NHAVA SHEVA' and fleet_status = 'available' order by container_no limit 2);
  get diagnostics n = row_count; perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('two boxes written another way', n::text, '2');
  perform pg_temp.act(sid, kin);
  perform pg_temp.eq('box balance', (select string_agg(distinct x.port, ',') from public.kl_box_balance(14) x where x.port ilike '%nhava%'), 'NHAVA SHEVA');
  perform pg_temp.eq('forecast', (select string_agg(distinct x.port, ',') from public.kl_box_forecast(14) x where x.port ilike '%nhava%'), 'NHAVA SHEVA');
  perform pg_temp.eq('Home, fleet by port', (select count(*)::text from public.kl_home_fleet(14) x where x.port ilike '%nhava%'), '1');
  perform pg_temp.db();
  perform pg_temp.eq('morning gaps: no port twice', (select count(*)::text from (select 1 from public._kl_mng_gaps(kin, t) x where x.rule = 'mk_ports' group by public._kl_port_key(x.ref) having count(*) > 1) y), '0');
  select container_no into ins from public.containers c where tenant_id = kin and fleet_status = 'available' and public.kl_box_port(c) = 'Nhava Sheva (INNSA)' and not exists (select 1 from public.kl_empty_move_boxes m where m.container_id = c.id) limit 1;
  perform pg_temp.act(sid, kin);
  perform pg_temp.eq('empty move from the same port written another way', (public.kl_empty_move_create('NHAVA SHEVA', 'SOHAR', array[ins]) is not null)::text, 'true');
  perform pg_temp.no('empty move to the same port written another way', format('select public.kl_empty_move_create(''NHAVA SHEVA'', ''Nhava Sheva (INNSA)'', array[%L])', ins), '%must be different%');
  perform pg_temp.no('empty move from another port', format('select public.kl_empty_move_create(''MUNDRA'', ''SOHAR'', array[%L])', ins), 'Box % is at %');
  perform pg_temp.db();
  -- the departure report goes by the day the containers sailed, not by the ETD
  select x.booking_id into bk from public._kl_tdr_rows(kin, t - 200) x limit 1;
  perform set_config('session_replication_role', 'replica', true);
  delete from public.container_activity_marks where booking_id = bk and key = 'vessel_sailed';
  update public.bookings set etd = t + 12, shipped_on_board = null where id = bk;
  insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at) values (kin, bk, 'vessel_sailed', 'TSTU1234567', (t - 2)::timestamptz);
  perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.eq('departure report, sailed before the ETD', (select max(x.sailed)::text from public._kl_tdr_rows(kin, t - 3) x where x.booking_id = bk), (t - 2)::text);
  -- repairs of RKS
  select c.ff_shipment_id, c.id into ff, fc from public.ff_containers c join public.ff_shipments b on b.id = c.ff_shipment_id where b.tenant_id = rks and c.container_no is not null order by b.created_at desc limit 1;
  perform pg_temp.act(sid, rks);
  perform pg_temp.no('repaired tomorrow', format('select public.set_ff_container_repair(%L, %L, %L)', ff, fc, jsonb_build_object('repaired_on', t + 1)), '%after today%');
  perform pg_temp.no('invoice of tomorrow', format('select public.set_ff_container_repair(%L, %L, %L)', ff, fc, jsonb_build_object('invoice_date', t + 1)), '%after today%');
  perform pg_temp.no('a cost of 9,999 crore', format('select public.set_ff_container_repair(%L, %L, %L)', ff, fc, jsonb_build_object('damage_cost', '99999999999')), '%');
  perform public.set_ff_container_repair(ff, fc, jsonb_build_object('damage_cost', '4500', 'invoice_no', 'TEST-1', 'repaired_on', t));
  perform pg_temp.no('settled, nobody pays', format('select public.set_ff_container_repair(%L, %L, %L)', ff, fc, jsonb_build_object('status', 'settled')), '%pays%');
  perform public.set_ff_container_repair(ff, fc, jsonb_build_object('charge_to', 'company')); perform public.set_ff_container_repair(ff, fc, jsonb_build_object('status', 'settled'));
  raise notice 'ok   settled once somebody pays';
  -- a Kinetic M&R job
  perform pg_temp.db(); select id into box from public.containers where tenant_id = kin and fleet_status = 'damaged' order by container_no limit 1;
  perform pg_temp.act(sid, kin);
  perform pg_temp.no('gate-in of next month', format('select public.kl_mnr_open(%L, ''TEST dent'', null, null, null, now() + interval ''30 days'')', box), '%after today%');
  perform pg_temp.db();
end $t$;
rollback;
