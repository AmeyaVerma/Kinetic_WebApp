-- 3736: the Kinetic lists with five times today's bookings, half of the containers with a running clock. On a LOCAL copy with every migration; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/speed-db.sql
\set QUIET 1
\pset tuples_only on
begin;
set local session_replication_role = replica;
create temp table g as select generate_series(1, 4) g;
create function pg_temp.n(t text, g int) returns text language sql immutable as $$ select 'TST' || chr(65 + g) || lpad((abs(hashtext(t || g)) % 10000000)::text, 7, '0') $$;
insert into bookings select (jsonb_populate_record(null::bookings, to_jsonb(b) || jsonb_build_object('id', md5(b.id::text || g)::uuid, 'booking_ref', b.booking_ref || '-' || g, 'bl_no', null, 'hbl_no', null))).* from bookings b, g where b.module = 'nvocc';
insert into containers select (jsonb_populate_record(null::containers, to_jsonb(c) || jsonb_build_object('id', md5(c.id::text || g)::uuid, 'container_no', pg_temp.n(c.container_no, g)))).* from containers c, g where c.id in (select container_id from booking_containers) on conflict do nothing;
insert into booking_containers select (jsonb_populate_record(null::booking_containers, to_jsonb(b) || jsonb_build_object('id', md5(b.id::text || g)::uuid, 'booking_id', md5(b.booking_id::text || g)::uuid, 'container_id', md5(b.container_id::text || g)::uuid))).* from booking_containers b, g on conflict do nothing;
insert into container_activity_marks (tenant_id, booking_id, container_no, key, completed_at)
  select b.tenant_id, b.id, c.container_no, case when b.direction = 'Import' then 'discharge' else 'gate_out' end, now() - interval '12 days' from booking_containers bc join bookings b on b.id = bc.booking_id join containers c on c.id = bc.container_id
   where c.container_no like 'TST%' and abs(hashtext(c.container_no)) % 2 = 0 on conflict do nothing;
analyze bookings; analyze containers; analyze booking_containers; analyze container_activity_marks;
create function pg_temp.fast(q text, lim int) returns text language plpgsql as $$ declare t timestamptz; m numeric := 1e9; n int; begin
  for i in 1..4 loop t := clock_timestamp(); execute 'select count(*) from (select * from public.' || q || ') x' into n; m := least(m, extract(epoch from clock_timestamp() - t) * 1000); end loop;
  if m > lim then raise exception '% takes % ms, more than %', q, round(m), lim; end if; return format('ok %s %s ms, %s rows', q, round(m), n); end $$;
update profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
select set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true) \gset z
set local role authenticated;
select count(*) || ' NVOCC bookings' from bookings where module = 'nvocc';
select pg_temp.fast(q, l) from (values ('kl_mnr_boxes(null)', 1500), ('kl_do_board()', 2500), ('kl_dnd_board(false)', 2500), ('kl_list_counts(''nvocc'')', 2500), ('rks_alerts()', 2500), ('to_put_right()', 2500), ('md_everything()', 2500)) v(q, l);
rollback;
