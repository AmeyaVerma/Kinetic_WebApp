-- Container rules (4075, kr/147) on a throwaway copy. Everything rolls back.   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/container-rules-db.sql
\set QUIET on
begin;
\ir ../payments/people.sql
do $t$
declare
  kin uuid := pg_temp.co('kinetic'); ex uuid; im uuid; i2 uuid; dep uuid; c1 uuid; n1 text; c2 uuid; n2 text; r uuid; r2 uuid; s text; t date := (now() at time zone 'Asia/Kolkata')::date; v text; no1 text;
begin
  select id into dep from public.empty_depots where tenant_id = kin and merged_into is null and coalesce(status, '') <> 'Inactive' order by name limit 1;
  select id, container_no into c1, n1 from public.containers x where tenant_id = kin and fleet_status = 'available' and size like '20%' and not exists (select 1 from public.booking_containers b where b.container_id = x.id and b.released_at is null) order by container_no limit 1;
  select id, container_no into c2, n2 from public.containers x where tenant_id = kin and fleet_status = 'available' and size like '20%' and id <> c1 and not exists (select 1 from public.booking_containers b where b.container_id = x.id and b.released_at is null) order by container_no limit 1;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.bookings (tenant_id, booking_ref, module, direction, container_qty, container_type, booking_party_name, depot_id) values (kin, 'TEST-CR-EX', 'nvocc', 'Export', 2, '20GP', 'TEST Customer', dep) returning id into ex;
  insert into public.bookings (tenant_id, booking_ref, module, direction, container_qty, container_type, booking_party_name) values (kin, 'TEST-CR-I1', 'nvocc', 'Import', 1, '20GP', 'TEST Customer') returning id into im;
  insert into public.bookings (tenant_id, booking_ref, module, direction, container_qty, container_type, booking_party_name) values (kin, 'TEST-CR-I2', 'nvocc', 'Import', 1, '20GP', 'TEST Customer') returning id into i2;
  update public.containers set fleet_status = 'on_vessel' where id = c1;
  perform set_config('session_replication_role', 'origin', true);

  -- 1. reuse
  perform pg_temp.be('sid', 'kinetic');
  perform public.kl_attach_import_box(im, n1);
  perform pg_temp.no(format('select public.kl_attach_import_box(%L, %L)', i2, n1), 'still on TEST-CR-I1');
  perform pg_temp.no(format('select public.kl_allocate_box(%L, %L)', ex, n1), 'not available');
  perform pg_temp.no(format('update public.containers set fleet_status = ''available'' where id = %L', c1), 'Record its empty return first');
  perform pg_temp.back();
  perform pg_temp.eq('the box stays where it is', (select booking_id::text from public.booking_containers where container_id = c1 and released_at is null), im::text);
  perform set_config('session_replication_role', 'replica', true); update public.bookings set container_nos = '{}', container_details = '[]' where id = im; perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.be('sid', 'kinetic');
  perform public.kl_attach_import_box(i2, n1);
  perform pg_temp.back();
  perform pg_temp.eq('put on the wrong import and taken off again: free for the right one', (select booking_id::text from public.booking_containers where container_id = c1 and released_at is null), i2::text);
  perform pg_temp.be('sid', 'kinetic');
  insert into public.container_events (container_id, event, event_at, booking_id) values (c1, 'discharge', now() - interval '2 hours', i2);
  insert into public.container_events (container_id, event, event_at, booking_id) values (c1, 'gate_out_port', now() - interval '1 hour', i2);
  insert into public.container_events (container_id, event, event_at, booking_id, depot_id) values (c1, 'gate_in_depot', now() - interval '30 minutes', i2, dep);
  perform pg_temp.back();
  perform pg_temp.eq('its empty return sets the status by itself', (select fleet_status from public.containers where id = c1), 'empty_returned');

  -- 2. the CRO
  perform pg_temp.be('chi', 'kinetic');
  perform pg_temp.no(format('select public.kl_issue_cro(%L, ''20GP'', 3, %L, %L)', ex, dep, t + 5), 'booking is for 2 and the CROs would release 3');
  perform pg_temp.be('sid', 'kinetic');
  perform pg_temp.no(format('select public.kl_issue_cro(%L, ''20GP'', 3, %L, %L)', ex, dep, t + 5), 'Type why');
  perform public.kl_issue_cro(ex, '20GP', 2, dep, t + 5);
  perform public.kl_issue_cro(ex, '20GP', 2, dep, t + 6); -- replaces the first one, so still 2
  perform pg_temp.no(format('select public.kl_issue_cro(%L, ''40HC'', 1, %L, %L)', ex, dep, t + 5), 'would release 3');
  perform public.kl_issue_cro(ex, '40HC', 1, dep, t + 5, null, null, 'One box extra, the booking follows');
  perform pg_temp.back();
  perform pg_temp.eq('the reason is kept', (select over_reason from public.cro_documents where booking_id = ex and size_group = '40HC'), 'One box extra, the booking follows');
  perform pg_temp.eq('no reason on a CRO inside the booking', (select count(*)::text from public.cro_documents where booking_id = ex and size_group = '20GP' and over_reason is not null), '0');

  -- 3. a repair by mistake
  perform pg_temp.be('dha', 'kinetic');
  r := public.kl_mnr_open(c1, 'TEST dent', dep, null, null, null, 'customer', i2);
  select job_no into no1 from public.mnr_estimates where id = r;
  perform public.kl_mnr_set_lines(r, '[{"repair":"TEST straighten","hours":1,"responsibility":"user"}]');
  perform public.kl_mnr_send_for_approval(r);
  perform pg_temp.no(format('select public.kl_mnr_remove(%L, '' '')', r), 'Type why');
  s := public.kl_mnr_remove(r, 'Wrong container');
  perform pg_temp.eq('removed, the box is as before the repair', s, 'back');
  perform pg_temp.eq('listed as removed', (public.kl_mnr_removed_list() -> 0 ->> 'job') || ' ' || (public.kl_mnr_removed_list() -> 0 ->> 'reason'), no1 || ' Wrong container');
  r2 := public.kl_mnr_open(c1, 'TEST dent 2', dep, null, null, null, 'kinetic', i2);
  perform pg_temp.yes('its number is not used again', (select job_no from public.mnr_estimates where id = r2) > no1);
  perform pg_temp.back();
  perform pg_temp.eq('nothing waits for approval', (select status from public.approvals where entity_type = 'repair_estimate' and entity_id = r::text), 'Rejected');
  perform pg_temp.eq('its lines are kept', (select was -> 'lines' -> 0 ->> 'repair' from public.kl_mnr_removed where id = r), 'TEST straighten');
  update public.mnr_estimates set stage = 'closed', closed_at = now() where id = r2;
  perform pg_temp.be('dha', 'kinetic');
  perform pg_temp.no(format('select public.kl_mnr_remove(%L, ''Wrong container'')', r2), 'Only an Admin');
  perform pg_temp.no('select count(*) from public.kl_mnr_removed', 'permission denied');
  perform pg_temp.be('sid', 'kinetic');
  perform public.kl_mnr_remove(r2, 'Wrong container');
  perform pg_temp.be('sid', 'rks');
  perform pg_temp.eq('RKS sees none of it', public.kl_mnr_removed_list()::text, '[]');
  perform pg_temp.back();
end $t$;
rollback;
