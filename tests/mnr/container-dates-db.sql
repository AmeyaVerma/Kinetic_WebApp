-- Container dates (4035) on a throwaway copy: nothing before the sailing on Kinetic, the step date follows Undo on RKS, new lists keep their order. Everything rolls back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/mnr/container-dates-db.sql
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
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; dha constant uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  bk uuid; ff uuid; box text; sob date; f text; rowsj jsonb; a text; b text; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  -- Kinetic: nothing after the sailing before Shipped on board
  select x.id, x.shipped_on_board into bk, sob from public.bookings x where x.tenant_id = kin and x.module = 'nvocc' and x.shipped_on_board > '2026-11-20' and not coalesce(x.cancelled, false)
    and exists (select 1 from public.containers c where c.current_booking_id = x.id) order by x.booking_ref desc limit 1;
  select c.container_no into box from public.containers c where c.current_booking_id = bk limit 1;
  if bk is null or box is null then raise exception 'FAILED: no shipped booking with a container on this copy'; end if;
  perform pg_temp.act(dha, kin);
  perform pg_temp.no('Kinetic: Discharged before the ship sailed', format('select public.kl_set_box_dates(%L, ''discharge'', %L::jsonb)', bk, jsonb_build_array(jsonb_build_object('no', box, 'd', sob - 1))), '%before the ship sailed%');
  perform public.kl_set_box_dates(bk, 'discharge', jsonb_build_array(jsonb_build_object('no', box, 'd', sob + 5)));
  raise notice 'ok   Kinetic: Discharged after it is saved';

  -- RKS: a step date given by the containers goes when a date is taken off again
  perform pg_temp.db();
  select s.id into ff from public.ff_shipments s where s.tenant_id = rks and (select count(*) from public.ff_containers c where c.ff_shipment_id = s.id) > 1
    and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = s.id and (c.cfs_out_on is not null or c.empty_dropoff_on is not null or c.cfs_in_on is null))
    and not exists (select 1 from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code ilike '%cfs_out%' and d.step_date is not null) order by s.ref desc limit 1;
  if ff is null then raise notice 'skip RKS: no booking with every CFS in and no CFS out on this copy';
  else
    perform pg_temp.act(dha, rks);
    select jsonb_agg(jsonb_build_object('id', c.id, 'd', today)) into rowsj from public.ff_containers c where c.ff_shipment_id = ff;
    perform public.set_ff_container_dates(ff, 'cfs_out_on', rowsj);
    select string_agg(d.step_date::text, ',') into a from public.ff_step_dates d where d.ff_shipment_id = ff and d.step_code ilike '%cfs_out%';
    perform pg_temp.eq('RKS: CFS out on every container dates the step', a, today::text);
    select jsonb_agg(jsonb_build_object('id', c.id, 'd', null)) into rowsj from public.ff_containers c where c.ff_shipment_id = ff;
    perform public.set_ff_container_dates(ff, 'cfs_out_on', rowsj);
    select string_agg(d.step_date::text, ',') into a from public.ff_step_dates d where d.ff_shipment_id = ff and d.step_code ilike '%cfs_out%';
    perform pg_temp.eq('RKS: taken off again, the step has no date', a, null);
  end if;

  perform pg_temp.act(dha, rks);
  perform pg_temp.db();
  perform pg_temp.eq('every new container gets its own moment', (select pg_get_expr(adbin, adrelid) from pg_attrdef where adrelid = 'public.ff_containers'::regclass and pg_get_expr(adbin, adrelid) like '%timestamp%'), 'clock_timestamp()');
end $t$;
rollback;
\echo 'container dates (4035): all tests passed'
