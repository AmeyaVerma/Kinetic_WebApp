-- 3764: a container date typed on a booking moves the container in Fleet; corrected and erased dates follow; old bookings and hand-recorded moves are left alone.
-- 3763: a temporary customer rate that ends goes back to the customer's rate of before. LOCAL copy; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/fleet-follows-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.box(n text) returns text language sql security definer as $$ select fleet_status || '/' || status || '/' || coalesce(current_port, '-') || '/' || coalesce((select booking_ref from public.bookings where id = current_booking_id), 'free') from public.containers where container_no = n $$;
create function pg_temp.moves(n text) returns text language sql security definer as $$ select coalesce(string_agg(event || ' ' || (current_date - public.kl_local_date(event_at)), ', ' order by event_at, created_at), 'none')
  from public.container_events where cancelled_at is null and container_id = (select id from public.containers where container_no = n) $$;
create function pg_temp.d(b uuid, k text, n text, ago int) returns void language plpgsql as $$ begin perform public.kl_set_box_dates(b, k, jsonb_build_array(jsonb_build_object('no', n, 'd', current_date - ago))); end $$;
create function pg_temp.back(b uuid, n text) returns text language sql security definer as $$ select q.back_on::text from public._kl_boxes('346b813c-572d-487a-ba55-e800f04753fd', array[b]) q where q.container_no = n $$;
grant execute on all functions in schema pg_temp to authenticated;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  ex uuid := gen_random_uuid(); im uuid := gen_random_uuid(); o uuid := gen_random_uuid(); y uuid := gen_random_uuid(); y2 uuid := gen_random_uuid(); c uuid[]; i int; n text[]; v text;
  port uuid; ch uuid := gen_random_uuid(); pt uuid; ten uuid;
begin
  for i in 1..4 loop c[i] := gen_random_uuid(); n[i] := 'TESU000000' || i; end loop;
  insert into empty_depots (id, tenant_id, name) values (y, k, 'TEST YARD A'), (y2, k, 'TEST YARD B');
  set local session_replication_role = replica;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, container_type, container_qty, workflow_status, return_depot_id, container_nos)
    values (ex, k, 'TF-EX', 'nvocc', 'Export', 'Jawaharlal Nehru (Nhava Sheva)', 'Jebel Ali', current_date - 40, now(), '20GP', 2, 'Booked', y2, array[n[1], n[2], n[4]]),
           (im, k, 'TF-IM', 'nvocc', 'Import', 'Jebel Ali', 'Mundra Port', current_date - 40, now(), '20GP', 1, 'Booked', null, array[n[3]]),
           (o, k, 'TF-OLD', 'nvocc', 'Export', 'Mundra', 'Jebel Ali', current_date - 90, now(), '20GP', 1, 'Booked', null, array[n[1]]);
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, status, current_port, port, current_depot_id, depot)
    select c[x], k, n[x], '20', '20GP', case when x = 3 then 'on_vessel' else 'available' end, case when x = 3 then 'Loaded Full' else 'AVAILABLE' end, 'NHAVA SHEVA', 'NHAVA SHEVA', y, 'TEST YARD A' from generate_series(1, 4) x;
  insert into booking_containers (tenant_id, booking_id, container_id, size_group, allocated_at) values (k, ex, c[1], '20GP', now() - interval '30 days'), (k, ex, c[2], '20GP', now() - interval '30 days'), (k, im, c[3], '20GP', now());
  insert into booking_containers (tenant_id, booking_id, container_id, size_group, allocated_at, released_at, release_reason) values (k, o, c[1], '20GP', now() - interval '80 days', now() - interval '60 days', 'returned');
  set local session_replication_role = origin;

  -- the person who types the container dates
  perform pg_temp.be(dha);
  perform pg_temp.d(ex, 'gate_out', n[1], 20);
  perform pg_temp.eq('picked up', pg_temp.box(n[1]), 'empty_out/Pickup by Shipper/NHAVA SHEVA/TF-EX');
  perform pg_temp.d(ex, 'gate_in', n[1], 17);
  perform pg_temp.eq('gated in', pg_temp.box(n[1]), 'full_in/Gate In Full/NHAVA SHEVA/TF-EX');
  perform pg_temp.d(ex, 'gate_out', n[1], 19);
  perform pg_temp.eq('the pick-up corrected, the gate-in stays', pg_temp.moves(n[1]), 'gate_out_depot 19, gate_in_port 17');
  perform pg_temp.d(ex, 'gate_in', n[1], null);
  perform pg_temp.eq('the gate-in erased', pg_temp.box(n[1]) || ' ' || pg_temp.moves(n[1]), 'empty_out/Pickup by Shipper/NHAVA SHEVA/TF-EX gate_out_depot 19');
  perform pg_temp.d(ex, 'gate_out', n[1], null);
  perform pg_temp.eq('all erased', pg_temp.box(n[1]) || ' ' || pg_temp.moves(n[1]), 'available/AVAILABLE/NHAVA SHEVA/free none');
  reset role;
  perform pg_temp.eq('back in its depot, still on the booking', (select x.depot || (select '/' || count(*) from booking_containers z where z.container_id = x.id and z.booking_id = ex and z.released_at is null and z.picked_at is null) from containers x where x.id = c[1]), 'TEST YARD A/1');
  -- a gate-in without a pick-up invents nothing; the pick-up typed afterwards brings both; the whole way on one day keeps its order
  perform pg_temp.be(dha);
  perform pg_temp.d(ex, 'gate_in', n[1], 0); perform pg_temp.eq('no pick-up, no move', pg_temp.box(n[1]), 'available/AVAILABLE/NHAVA SHEVA/free');
  perform pg_temp.d(ex, 'gate_out', n[1], 0); perform pg_temp.eq('both on today', pg_temp.moves(n[1]) || ' ' || pg_temp.box(n[1]), 'gate_out_depot 0, gate_in_port 0 full_in/Gate In Full/NHAVA SHEVA/TF-EX');
  -- the whole way of an export container
  perform pg_temp.d(ex, 'gate_out', n[2], 30); perform pg_temp.d(ex, 'gate_in', n[2], 28); perform pg_temp.d(ex, 'vessel_sailed', n[2], 25);
  perform pg_temp.eq('sailed', split_part(pg_temp.box(n[2]), '/', 1), 'on_vessel');
  perform pg_temp.d(ex, 'discharge', n[2], 18); perform pg_temp.eq('discharged there', pg_temp.box(n[2]), 'discharged/Discharged/JEBEL ALI/TF-EX');
  perform pg_temp.d(ex, 'delivery', n[2], 15); perform pg_temp.d(ex, 'empty_return', n[2], 10);
  perform pg_temp.eq('empty back', pg_temp.box(n[2]) || ' ' || pg_temp.moves(n[2]), 'empty_returned/Gate In Empty/JEBEL ALI/free gate_out_depot 30, gate_in_port 28, load 25, discharge 18, gate_out_port 15, gate_in_depot 10');
  reset role;
  perform pg_temp.eq('in the return depot, off the booking', (select x.depot || '/' || (select release_reason from booking_containers z where z.container_id = x.id and z.booking_id = ex) from containers x where x.id = c[2]), 'TEST YARD B/returned');
  perform pg_temp.be(dha);
  perform pg_temp.d(ex, 'empty_return', n[2], 9);
  perform pg_temp.eq('the return corrected', split_part(pg_temp.moves(n[2]), 'gate_out_port ', 2) || ' ' || split_part(pg_temp.box(n[2]), '/', 1), '15, gate_in_depot 9 empty_returned');
  -- detention counts the typed dates as before
  perform pg_temp.eq('the clock', pg_temp.back(ex, n[2]), (current_date - 9)::text);
  -- an import container that came with the vessel, returned without a depot on the booking
  perform pg_temp.d(im, 'discharge', n[3], 6); perform pg_temp.d(im, 'delivery', n[3], 4); perform pg_temp.d(im, 'empty_return', n[3], 1);
  perform pg_temp.eq('import, whole way', pg_temp.box(n[3]), 'empty_returned/Gate In Empty/MUNDRA/free');
  reset role; perform pg_temp.eq('and in no depot', (select coalesce(depot, 'none') from containers where id = c[3]), 'none');
  -- an old booking that no longer holds the container
  perform pg_temp.be(sid); v := pg_temp.box(n[1]) || pg_temp.moves(n[1]);
  perform pg_temp.d(o, 'gate_out', n[1], 85); perform pg_temp.eq('an old booking moves nothing', pg_temp.box(n[1]) || pg_temp.moves(n[1]), v);
  -- a container only named on the booking comes on with the pick-up
  perform pg_temp.d(ex, 'gate_out', n[4], 3);
  reset role; perform pg_temp.eq('named only', (select fleet_status || '/' || (select count(*) from booking_containers z where z.container_id = x.id and z.booking_id = ex and z.released_at is null) from containers x where x.id = c[4]), 'empty_out/1');
  -- the agent's move with papers takes the place of the typed one; after a move by hand a corrected date leaves Fleet alone
  insert into container_events (tenant_id, container_id, event, event_at, booking_id, source, note) values (k, c[4], 'gate_out_depot', now() - interval '3 days', ex, 'agent_portal', 'EIR 7');
  perform pg_temp.eq('one pick-up, the agent''s', (select string_agg(source, ',') from container_events where container_id = c[4] and cancelled_at is null) || (select count(*) from booking_containers where container_id = c[4] and released_at is null), 'agent_portal1');
  perform pg_temp.be(dha); perform pg_temp.d(ex, 'gate_out', n[4], 2); perform pg_temp.d(ex, 'gate_in', n[4], 1);
  perform pg_temp.eq('the agent''s stays, the next follows', pg_temp.moves(n[4]), 'gate_out_depot 3, gate_in_port 1');
  reset role;
  if has_function_privilege('authenticated', '_kl_fleet_follow(uuid,text)', 'execute') then raise exception 'people can call the inner function'; end if;

  -- 3763, in both companies
  for ten in select t.id from tenants t where t.company_kind in ('rks', 'kinetic') loop
    select id into port from sea_ports where tenant_id = ten limit 1; select id into pt from parties where tenant_id = ten limit 1; ch := gen_random_uuid();
    insert into lc_charges (id, tenant_id, name) values (ch, ten, 'TEST CHARGE');
    insert into lc_rates (tenant_id, port_id, direction, party_id, charge_id, per, amount, valid_from, valid_to) values
      (ten, port, 'Export', pt, ch, 'bl', 500, '2030-01-01', null), (ten, port, 'Export', pt, ch, 'bl', 300, '2030-02-01', '2030-02-28');
    perform pg_temp.eq('before, during, after', (select string_agg(coalesce((select x.amount::int::text from _lc_resolve(ten, pt, port, 'Export', null, z.d) x where x.charge_id = ch), 'none'), ',' order by z.d) from (values (date '2029-12-31'), ('2030-01-15'), ('2030-02-28'), ('2030-03-01')) z(d)), 'none,500,300,500');
    perform pg_temp.be(sid, ten);
    perform pg_temp.eq('the sheet of March', (select r ->> 'amount' from jsonb_array_elements(lc_sheet(port, 'Export', '2030-03-01', pt) -> 'rows') r where r ->> 'charge_id' = ch::text), '500.00');
    perform pg_temp.eq('he is still in the list', (select count(*)::text from jsonb_array_elements(lc_sheet(port, 'Export', '2030-03-01') -> 'customers') r where r ->> 'party_id' = pt::text), '1');
    reset role;
    insert into lc_rates (tenant_id, port_id, direction, party_id, charge_id, per, removed, valid_from) values (ten, port, 'Export', pt, ch, 'bl', true, '2030-04-01');
    perform pg_temp.eq('ended by an Admin stays ended', (select count(*)::text from _lc_resolve(ten, pt, port, 'Export', null, '2030-05-01') x where x.charge_id = ch), '0');
    perform pg_temp.eq('no rate of before: none', (select count(*)::text from _lc_resolve(ten, (select id from parties where tenant_id = ten and id <> pt limit 1), port, 'Export', null, '2030-02-10') x where x.charge_id = ch), '0');
  end loop;
end $$;
rollback;
\echo ok fleet follows the typed dates, and a temporary rate goes back to the one before
