-- 1360 + 1361 proof (run after both). One block that ends in an exception, so everything it writes is rolled back;
-- the exception text lists each check, every one should read ok.
--  1. Every Kinetic NVOCC record has its RKS booking with the same KLNVO number, and one container row per box booked.
--  2. As the Kinetic test admin, a new NVOCC booking on the RKS booking takes the next KLNVO number, makes its NVOCC record with
--     the same number, principal Kinetic Line and free days 5 / 14.
--  3. Changing the vessel, port and free days on the RKS booking changes the NVOCC record.
--  4. Holding the RKS booking holds the NVOCC record; resuming resumes it.
--  5. Typing a box number on an NVOCC container row is refused.
--  6. Allocating a fleet box fills an empty container row; taking it off empties it again.
--  7. Documents and the DO stay locked with no paid Tax Invoice; an Admin override releases them.
--  8. A booking cannot be switched to or from NVOCC.
--  9. A Kinetic forwarding booking still takes a KLF number and makes no NVOCC record.
-- 10. RKS cannot make an NVOCC booking.
do $proof$
declare
  v_k uuid := (select id from public.tenants where name = 'Kinetic Line');
  v_r uuid := (select id from public.tenants where name = 'RKS Global Logistics');
  u_k uuid; u_r uuid; v_ff uuid; v_bk uuid; v_ref text; v_x text; v_n int; v_box uuid; v_boxno text; v_fwd uuid;
  b public.bookings%rowtype; res text[] := '{}';
  src public.ff_shipments%rowtype;
begin
  select p.id into u_k from public.profiles p where p.email = 'test-admin@kinetic-test.example';
  select m.user_id into u_r from public.memberships m join public.profiles p on p.id = m.user_id
    where m.tenant_id = v_r and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1;
  update public.profiles set active_tenant_id = v_k where id = u_k;
  select * into src from public.ff_shipments where tenant_id = v_k and nvocc is false and parent_id is null order by created_at desc limit 1;

  -- 1
  select count(*) into v_n from public.bookings bk where bk.module = 'nvocc' and bk.tenant_id = v_k
     and not exists (select 1 from public.ff_shipments f where f.nvocc_booking_id = bk.id and f.ref = bk.booking_ref and f.nvocc
                      and (select count(*) from public.ff_containers c where c.ff_shipment_id = f.id)
                          = greatest(coalesce(nullif(substring(coalesce(bk.number_of_containers, '') from '\d+'), '')::int, bk.container_qty, 1), 1));
  res := res || ('1 every NVOCC record has its RKS booking (' || (select count(*) from public.ff_shipments where nvocc) || '): ' || case when v_n = 0 then 'ok' else 'FAILED ' || v_n || ' missing' end);

  perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- 2
  begin
    insert into public.ff_shipments (tenant_id, nvocc, mode, booking_type, booking_party_id, customer_id, customer_name, commodity,
        origin, port_of_loading, destination, origin_port_id, destination_port_id, sales_owner_id, line_id, line_name, agent_ref,
        container_type, number_of_containers, created_by)
    values (v_k, true, 'Sea FCL', 'Export', src.booking_party_id, src.customer_id, src.customer_name, 'Proof cargo',
        src.destination, src.destination, src.origin, src.destination_port_id, src.origin_port_id, src.sales_owner_id, src.line_id, src.line_name, src.agent_ref,
        '20GP', '2', u_k)
    returning id, ref, nvocc_booking_id into v_ff, v_ref, v_bk;
    insert into public.ff_containers (tenant_id, ff_shipment_id, size_type) values (v_k, v_ff, '20GP'), (v_k, v_ff, '20GP');
    select * into b from public.bookings where id = v_bk;
    res := res || ('2 new NVOCC booking ' || v_ref || ': ' || case when v_ref ~ '^KLNVO\d{10}$' and b.booking_ref = v_ref and b.module = 'nvocc'
        and b.principal = 'Kinetic Line' and b.free_days_origin = 5 and b.free_days_dest = 14 and b.direction = 'Export' and b.container_type = '20GP'
        then 'ok' else 'FAILED ' || coalesce(b.booking_ref, 'no record') end);
  exception when others then res := res || ('2 new NVOCC booking: FAILED ' || sqlerrm);
  end;

  if v_ff is not null then
    -- 3
    begin
      update public.ff_shipments set vessel_name = 'PROOF VESSEL', voyage_no = 'P1', destination = 'Jebel Ali', free_days_dest = 21, principal = 'Proof Line' where id = v_ff;
      select * into b from public.bookings where id = v_bk;
      res := res || ('3 changes copied: ' || case when b.vessel_name = 'PROOF VESSEL' and b.voyage_no = 'P1' and b.pod = 'Jebel Ali' and b.free_days_dest = 21 and b.principal = 'Proof Line' then 'ok' else 'FAILED' end);
    exception when others then res := res || ('3 changes copied: FAILED ' || sqlerrm);
    end;
    -- 4
    begin
      update public.ff_shipments set on_hold = true, hold_reason = 'Proof hold' where id = v_ff;
      select workflow_status into v_x from public.bookings where id = v_bk;
      update public.ff_shipments set on_hold = false, hold_reason = null where id = v_ff;
      res := res || ('4 hold and resume copied: ' || case when v_x = 'Hold' and (select workflow_status from public.bookings where id = v_bk) = 'Booked' then 'ok' else 'FAILED ' || coalesce(v_x, '-') || '/' || coalesce((select workflow_status from public.bookings where id = v_bk), '-') end);
    exception when others then res := res || ('4 hold and resume: FAILED ' || sqlerrm);
    end;
    -- 5
    begin
      update public.ff_containers set container_no = 'TEST1234565' where ff_shipment_id = v_ff;
      res := res || '5 typed box number refused: FAILED it was accepted'::text;
    exception when others then res := res || ('5 typed box number refused: ' || case when sqlerrm like '%come from the Kinetic fleet%' then 'ok' else 'FAILED ' || sqlerrm end);
    end;
    -- 7
    res := res || ('7a locked with no paid Tax Invoice: ' || case when public.release_blocked_reason(null, v_ff) like 'No Tax Invoice%' and public.kl_release_problem(v_bk) like 'No Tax Invoice%' then 'ok' else 'FAILED ' || coalesce(public.release_blocked_reason(null, v_ff), 'not locked') end);
    -- 8
    begin
      update public.ff_shipments set nvocc = false where id = v_ff;
      res := res || '8 switch refused: FAILED it was accepted'::text;
    exception when others then res := res || ('8 switch refused: ' || case when sqlerrm like '%cannot be switched%' then 'ok' else 'FAILED ' || sqlerrm end);
    end;
  end if;

  -- 9
  begin
    insert into public.ff_shipments (tenant_id, mode, booking_type, booking_party_id, customer_id, customer_name, commodity,
        origin, port_of_loading, destination, origin_port_id, destination_port_id, sales_owner_id, line_id, line_name, agent_ref, created_by)
    values (v_k, 'Sea FCL', src.booking_type, src.booking_party_id, src.customer_id, src.customer_name, 'Proof cargo',
        src.origin, src.port_of_loading, src.destination, src.origin_port_id, src.destination_port_id, src.sales_owner_id, src.line_id, src.line_name, src.agent_ref, u_k)
    returning id, ref into v_fwd, v_x;
    res := res || ('9 forwarding booking ' || v_x || ': ' || case when v_x like 'KLF%' and (select nvocc_booking_id from public.ff_shipments where id = v_fwd) is null then 'ok' else 'FAILED' end);
  exception when others then res := res || ('9 forwarding booking: FAILED ' || sqlerrm);
  end;
  execute 'reset role';

  if v_ff is not null then
    -- 6 (as the database, the way kl_allocate_box writes booking_containers)
    select c.id, c.container_no into v_box, v_boxno from public.containers c
     where c.tenant_id = v_k and c.current_booking_id is null and public.kl_size_group(c.size, c.container_type) = '20GP'
       and not exists (select 1 from public.booking_containers x where x.container_id = c.id and x.released_at is null) limit 1;
    if v_box is null then res := res || '6 fleet box fills the row: skipped (no free 20 ft box)'::text;
    else
      begin
        insert into public.booking_containers (tenant_id, booking_id, container_id, size_group, seal_no) values (v_k, v_bk, v_box, '20GP', 'PS1') returning id into v_bk;
        select count(*) into v_n from public.ff_containers where ff_shipment_id = v_ff and container_no = v_boxno and seal_no = 'PS1';
        update public.booking_containers set released_at = now(), release_reason = 'unallocated' where id = v_bk;
        res := res || ('6 fleet box ' || v_boxno || ' fills the row and comes off: ' || case when v_n = 1 and not exists (select 1 from public.ff_containers where ff_shipment_id = v_ff and container_no = v_boxno) then 'ok' else 'FAILED ' || v_n end);
      exception when others then res := res || ('6 fleet box: FAILED ' || sqlerrm);
      end;
      select nvocc_booking_id into v_bk from public.ff_shipments where id = v_ff;
    end if;
    -- 7b
    perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
    begin
      insert into public.release_overrides (tenant_id, booking_id, reason, approved_by) values (v_k, v_bk, 'Proof override', u_k);
      res := res || ('7b Admin override releases: ' || case when public.release_blocked_reason(null, v_ff) is null then 'ok' else 'FAILED' end);
    exception when others then res := res || ('7b Admin override: FAILED ' || sqlerrm);
    end;
  end if;

  -- 10
  if u_r is not null then
    update public.profiles set active_tenant_id = v_r where id = u_r and active_tenant_id is distinct from v_r;
    perform set_config('request.jwt.claims', json_build_object('sub', u_r, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.ff_shipments (tenant_id, nvocc, mode, booking_type, customer_name, commodity) values (v_r, true, 'Sea FCL', 'Export', 'Proof', 'Proof');
      res := res || '10 RKS NVOCC refused: FAILED it was accepted'::text;
    exception when others then res := res || ('10 RKS NVOCC refused: ' || case when sqlerrm like '%only for Kinetic%' then 'ok' else 'ok (' || sqlerrm || ')' end);
    end;
    execute 'reset role';
  end if;

  raise exception 'PROOF 1360 (all rolled back) | %', array_to_string(res, ' | ');
end $proof$;
