-- 3737: a declared VGM counts, a container stands where its trip ended, a merged depot takes its containers along, a CRO issued again has its own number, a merge never fails on or loses an open CRO.
-- Run from the root of the repository: it reads the one-time statement from the file itself.
-- LOCAL copy; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/boxes-follow-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  ex uuid := gen_random_uuid(); im uuid := gen_random_uuid(); c uuid[]; d uuid[]; i int; n text[]; r text;
begin
  for i in 1..4 loop c[i] := gen_random_uuid(); d[i] := gen_random_uuid(); n[i] := 'TESU000000' || i; end loop;
  insert into empty_depots (id, tenant_id, name) select d[x], k, 'TEST YARD ' || x from generate_series(1, 4) x;
  set local session_replication_role = replica;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, container_type, container_qty, workflow_status, depot_id, return_depot_id)
    values (ex, k, 'TBOX-1', 'nvocc', 'Export', 'NHAVA SHEVA', 'Jebel Ali', current_date, now() + interval '5 days', now() + interval '9 days', '20GP', 2, 'Booked', d[1], null),
           (im, k, 'TBOX-2', 'nvocc', 'Import', 'JEBEL ALI', 'Jawaharlal Nehru (Nhava Sheva)', current_date - 40, now() - interval '30 days', now() - interval '20 days', '20GP', 1, 'Booked', null, d[3]);
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, current_port, port, current_depot_id, depot)
    select c[x], k, n[x], '20', '20GP', case when x = 3 then 'full_out' else 'available' end, case when x = 3 then 'JEBEL ALI' else 'NHAVA SHEVA' end, case when x = 3 then 'JEBEL ALI' else 'NHAVA SHEVA' end, d[case when x = 4 then 2 else 1 end], 'TEST YARD ' || case when x = 4 then 2 else 1 end from generate_series(1, 4) x;
  set local session_replication_role = origin;

  -- 1 the VGM: declared after and before the container is on the booking
  insert into booking_containers (tenant_id, booking_id, container_id, size_group) values (k, ex, c[1], '20GP');
  perform pg_temp.eq('VGM asked for', ((_kl_docs_missing(ex) -> 'docs') ? 'VGM')::text, 'true');
  perform pg_temp.be(chi);
  insert into booking_vgm (booking_id, container_no, weight_kg, method, declared_by) values (ex, 'TESU 0000001', 21800, 'Method 1 (weighed)', 'Test'), (ex, n[2], 20100, 'Method 1 (weighed)', 'Test');
  reset role;
  perform pg_temp.eq('declared', (select vgm_kg::text from booking_containers where booking_id = ex and container_id = c[1]), '21800');
  insert into booking_containers (tenant_id, booking_id, container_id, size_group) values (k, ex, c[2], '20GP');
  perform pg_temp.eq('declared before it was allocated', (select vgm_kg::text from booking_containers where booking_id = ex and container_id = c[2]), '20100');
  perform pg_temp.eq('VGM no longer asked for', ((_kl_docs_missing(ex) -> 'docs') ? 'VGM')::text, 'false');
  update booking_vgm set weight_kg = 20200 where booking_id = ex and container_no = n[2];
  perform pg_temp.eq('changed', (select vgm_kg::text from booking_containers where booking_id = ex and container_id = c[2]), '20200');
  delete from booking_vgm where booking_id = ex and container_no = n[2];
  perform pg_temp.eq('taken away, asked for again', ((_kl_docs_missing(ex) -> 'docs') ? 'VGM')::text, 'true');

  -- 4 the CRO: another depot, then the same depot, then after a voided one
  perform pg_temp.be(chi);
  perform kl_issue_cro(ex, '20GP', 2, d[1], current_date + 5); perform kl_issue_cro(ex, '20GP', 2, d[2], current_date + 5); perform kl_issue_cro(ex, '20GP', 2, d[2], current_date + 6);
  reset role;
  select string_agg(cro_no, ' ' order by version) into r from cro_documents where booking_id = ex;
  perform pg_temp.eq('three CROs, three numbers', r, 'TBOX-1_CRO_2X20 TBOX-1_CRO_2X20_V2 TBOX-1_CRO_2X20_V3');
  perform pg_temp.eq('live after the replacement in the same depot', (select count(*)::text from cro_documents where booking_id = ex and version = 2 and voided_at is not null), '1');

  -- 3 a depot is merged, and the one it went into is merged again
  perform pg_temp.be(sid); perform merge_empty_depots(d[4], d[2]); reset role;
  perform pg_temp.eq('the container goes along', (select depot from containers where id = c[4]), 'TEST YARD 4');
  perform pg_temp.eq('and the CRO that is open', (select depot_id::text from cro_documents where booking_id = ex and version = 3), d[4]::text);
  perform pg_temp.eq('no container of the company is left in a merged depot', (select count(*)::text from containers x join empty_depots e on e.id = x.current_depot_id where e.merged_into is not null), '0');

  -- 2 the trip ends: dates only (export, no return depot), and an import with a return depot
  insert into booking_containers (tenant_id, booking_id, container_id, size_group) values (k, im, c[3], '20GP');
  insert into container_activity_marks (tenant_id, booking_id, container_no, key, completed_at)
    select k, b, x, 'empty_return', now() - interval '1 day' from (values (ex, n[1]), (ex, n[2]), (im, n[3])) v(b, x);
  set local session_replication_role = replica; update containers set current_port = 'SOHAR', port = 'SOHAR' where id = c[2]; set local session_replication_role = origin;
  insert into booking_containers (tenant_id, booking_id, container_id, size_group, allocated_at, released_at, release_reason) values (k, im, c[2], '20GP', now(), now(), 'returned');
  insert into booking_milestones (tenant_id, booking_id, key, completed_at, note) select k, b, 'lc_close', now(), 'closed for the test' from unnest(array[ex, im]) b;
  perform pg_temp.eq('the export ends at the far port', (select current_port || '/' || coalesce(depot, 'no depot') || '/' || fleet_status from containers where id = c[1]), 'JEBEL ALI/no depot/available');
  perform pg_temp.eq('the import ends at the return depot', (select current_port || '/' || depot || '/' || fleet_status from containers where id = c[3]), 'NHAVA SHEVA/TEST YARD 3/empty_returned');
  perform pg_temp.eq('a container that went on another booking since is left alone', (select current_port from containers where id = c[2]), 'SOHAR');
end $$;

-- 5 two depots become one while a booking has an open CRO of the same size at both: the merge goes through, both CROs stay open, and the newest one counts
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); bx uuid := gen_random_uuid(); a uuid := gen_random_uuid(); z uuid := gen_random_uuid(); old_cro uuid; new_cro uuid; other uuid; w uuid; bz uuid := gen_random_uuid();
begin
  insert into empty_depots (id, tenant_id, name) values (a, k, 'TEST YARD A'), (z, k, 'TEST YARD Z');
  set local session_replication_role = replica;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, container_type, container_qty, workflow_status, depot_id)
    select v, k, r, 'nvocc', 'Export', 'NHAVA SHEVA', 'Jebel Ali', current_date, now() + interval '5 days', now() + interval '9 days', '20GP', 2, 'Booked', a from (values (b1, 'TBOX-3'), (b2, 'TBOX-4')) t(v, r);
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, current_port, port, current_depot_id, depot)
    values (bx, k, 'TESU0000009', '20', 'GP', 'available', 'NHAVA SHEVA', 'NHAVA SHEVA', a, 'TEST YARD A'), (bz, k, 'TESU0000008', '20', 'GP', 'available', 'NHAVA SHEVA', 'NHAVA SHEVA', a, 'TEST YARD A');
  set local session_replication_role = origin;
  perform pg_temp.be(chi);
  old_cro := kl_issue_cro(b1, '20GP', 2, z, current_date + 5); new_cro := kl_issue_cro(b1, '20GP', 2, a, current_date + 5); other := kl_issue_cro(b2, '20GP', 2, a, current_date + 5);
  perform pg_temp.be(sid); perform merge_empty_depots(z, a); reset role;
  perform pg_temp.eq('both CROs are still open', (select count(*)::text from cro_documents where id in (old_cro, new_cro) and status = 'Issued' and voided_at is null), '2');
  perform pg_temp.eq('each at its own depot', (select string_agg(case depot_id when z then 'kept' when a then 'merged' end, ' ' order by version) from cro_documents where id in (old_cro, new_cro)), 'kept merged');
  perform pg_temp.eq('a booking with one CRO: it goes along', (select depot_id::text from cro_documents where id = other), z::text);
  perform pg_temp.be(chi); w := kl_pickup_box(b1, 'TESU0000009', z); reset role;
  perform pg_temp.eq('picked up at the merged depot on the newest CRO', (select cro_id::text from booking_containers where id = w), new_cro::text);
  perform pg_temp.be(chi); w := kl_pickup_box(b1, 'TESU0000008', null); reset role;
  perform pg_temp.eq('no depot named: the same CRO', (select cro_id::text from booking_containers where id = w), new_cro::text);
  perform pg_temp.eq('and gate out of the depot it was merged into', (select depot_id::text from container_events where container_id = bz and event = 'gate_out_depot'), z::text);
end $$;

-- 6 the one-time statement of the file itself, on open CROs left behind in merged depots: two of a booking come to one depot, one has its place taken, one is free, one is void
create temp table t_cro (n int, id uuid);
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; b uuid[]; d uuid[]; i int;
begin
  for i in 1..3 loop b[i] := gen_random_uuid(); d[i] := gen_random_uuid(); end loop;
  set local session_replication_role = replica;
  insert into empty_depots (id, tenant_id, name, merged_into) values (d[1], k, 'TEST YARD P', null), (d[2], k, 'TEST YARD Q', d[1]), (d[3], k, 'TEST YARD R', d[2]);
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, container_type, container_qty, workflow_status) select b[x], k, 'TBOX-1' || x, 'nvocc', 'Export', 'NHAVA SHEVA', 'Jebel Ali', current_date, '20GP', 2, 'Booked' from generate_series(1, 3) x;
  for i in 1..7 loop insert into t_cro values (i, gen_random_uuid()); end loop;
  insert into cro_documents (id, tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, depot_id, version, voided_at)
    select (select t.id from t_cro t where t.n = v.n), k, b[v.bk], 'Issued', now(), current_date + 5, 'T' || v.n, '20GP', 2, d[v.dp], v.ver, case when v.void then now() end
      from (values (1, 1, 2, 1, false), (2, 1, 3, 2, false), (3, 2, 1, 1, false), (4, 2, 2, 2, false), (5, 3, 2, 3, false), (6, 3, 2, 1, true), (7, 3, 3, 2, true)) v(n, bk, dp, ver, void);
  set local session_replication_role = origin;
end $$;
\set once `sed -n '/^update public.cro_documents c set depot_id = m.goes_to/,/;$/p' supabase/migrations/3737_kl_boxes_follow.sql`
:once
select pg_temp.eq('left behind: the newest of two goes, an occupied place is respected, a free one goes, void ones stay', (select string_agg(t.n || right(d.name, 1), ' ' order by t.n) from t_cro t join cro_documents c using (id) join empty_depots d on d.id = c.depot_id), '1Q 2P 3P 4Q 5P 6Q 7R');
select pg_temp.eq('none was voided', (select count(*)::text from t_cro t join cro_documents c using (id) where c.voided_at is null and c.status = 'Issued'), '5');
rollback;
\echo containers follow the work: passed
