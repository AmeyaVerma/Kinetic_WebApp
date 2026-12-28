-- 4017: "Job order sent to CFS" stands only on an import whose final place is Nhava Sheva. Run on a local copy that has 4017; nothing is kept.
\set QUIET 1
begin;
do $t$ declare c record; r record; ff uuid; n int; begin
  for c in select t.id, t.name from tenants t where is_rks_tenant(t.id) or kl_tenant(t.id) loop
    select f.id into ff from ff_shipments f where f.tenant_id = c.id and f.booking_type = 'Import' and f.mode ilike 'sea%' and f.deleted_at is null and f.parent_id is null and f.lc_closed is not true and f.closed_at is null
      and not exists (select 1 from ff_lifecycle_ticks k join lifecycle_steps l on l.id = k.step_id where k.ff_shipment_id = f.id and l.code in ('imp_job_order', 'imp_do_release_cha') and k.unticked_at is null) order by f.ref desc limit 1;
    if ff is null then raise exception 'FAIL %: no import to test on', c.name; end if;
    for r in select * from (values ('Nhava Sheva', 'Nhava Sheva', true), (null, 'Nhava Sheva', true), ('', 'Jawaharlal Nehru (Nhava Sheva)', true), ('Nhava Sheva', 'Hazira Port/Surat', true), (null, null, true), ('Hazira Port/Surat', 'Hazira Port/Surat', false),
        (null, 'Hazira Port/Surat', false), ('Hazira Port/Surat', 'Nhava Sheva', false), ('Mundra', 'Mundra', false), ('ICD TUMB', 'Nhava Sheva', false)) v(fpod, pod, yes) loop
      set local session_replication_role = replica;
      update ff_shipments set fpod = r.fpod, destination = r.pod, fpod_port_id = null, destination_port_id = null, on_hold = false, is_test = false, pod_eta = (now() at time zone 'Asia/Kolkata')::date + 5, eta = null, workflow_status = 'Booked' where id = ff;
      delete from ff_containers where ff_shipment_id = ff; set local session_replication_role = origin;
      select count(*) into n from ff_steps_raw(ff) s where s.code = 'imp_job_order';
      if (n = 1) is distinct from r.yes then raise exception 'FAIL % %/%: % steps', c.name, r.fpod, r.pod, n; end if;
      select count(*) into n from _rks_mng_documents(c.id, (now() at time zone 'Asia/Kolkata')::date) m where m::text like '%job order not sent%' and m::text like '%' || ff || '%';
      if (n = 1) is distinct from r.yes then raise exception 'FAIL % %/% morning summary: %', c.name, r.fpod, r.pod, n; end if;
    end loop;
    raise notice 'ok  %: step and morning summary, 10 places', c.name;
  end loop;
end $t$;
rollback;
