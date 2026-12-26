-- A10 (SQL 3570, 3635): a booking to Hazira is never called an ICD and is asked for no job order, at RKS and on Kinetic freight. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/morning/final-place-db.sql
\set QUIET 1
begin;
do $$ declare t uuid; b uuid; place text; l text; n int; d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  foreach t in array array[(select id from tenants where company_kind = 'rks'), (select id from tenants where company_kind = 'kinetic')] loop
    select s.id into b from ff_shipments s where s.tenant_id = t and s.deleted_at is null and s.booking_type = 'Import' and exists (select 1 from ff_containers c where c.ff_shipment_id = s.id) order by s.created_at desc limit 1;
    if b is null then raise exception 'no import with containers at %', t; end if;
    foreach place in array array['Hazira Port/Surat', 'ICD TUMB'] loop
      set local session_replication_role = replica;
      update ff_shipments set fpod = place, fpod_port_id = null, cancelled_at = null, closed_at = null, lc_closed = false, on_hold = false, eta = d - 6, pod_eta = d - 6, dsr_actual_arrival = d - 6 where id = b;
      update ff_containers set fpod_out_on = null, fpod_in_on = null, cfs_in_on = null, cfs_out_on = null, empty_dropoff_on = null, discharged_on = d - 5, port_out_on = d - 4 where ff_shipment_id = b;
      delete from ff_lifecycle_ticks where ff_shipment_id = b;
      set local session_replication_role = origin;
      n := 0;
      for l in select to_jsonb(x)::text from _rks_mng_documents(t, d) x where to_jsonb(x)::text like '%' || b || '%' union all select to_jsonb(x)::text from _rks_mng_containers(t, d) x where to_jsonb(x)::text like '%' || b || '%' loop
        n := n + 1;
        if l ~* 'job order' then raise exception 'a job order is asked for a booking to %: %', place, l; end if;
        if place like 'Hazira%' and replace(l, 'm_icd_in', '') ~ '\mICD\M' then raise exception 'Hazira is called an ICD: %', l; end if;
      end loop;
      raise notice '% lines for a booking to %', n, place;
      if n = 0 then raise exception 'no line at all, nothing was tested'; end if;
    end loop;
  end loop;
end $$;
rollback;
\echo final place: all right
