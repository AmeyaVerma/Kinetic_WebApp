-- 1361  Move the existing Kinetic NVOCC bookings onto the RKS booking (needs 1360).
-- For every Kinetic bookings row with module 'nvocc' that has no RKS booking yet, add the ff_shipments row (nvocc = true,
-- same KLNVO number, nvocc_booking_id = that bookings row) and its empty container rows, one per box booked.
-- The bookings row is left exactly as it is (app.kl_twin = '1' stops the twin copy and the credit hold while this runs).
-- Boxes already allocated under Boxes and CRO are copied onto the container rows.
-- Undo: 1361_undo.sql.

do $backfill$
declare b record; v_ff uuid; v_n int; i int; v_agent uuid;
begin
  perform set_config('app.kl_twin', '1', true);
  for b in
    select bk.* from public.bookings bk
     where bk.module = 'nvocc' and public.kl_tenant(bk.tenant_id)
       and not exists (select 1 from public.ff_shipments f where f.nvocc_booking_id = bk.id)
     order by bk.booking_ref
  loop
    v_agent := public.try_uuid(case when b.direction = 'Import' then b.origin_agent_id else coalesce(b.pod_agent_id::text, b.destination_agent_id) end);
    insert into public.ff_shipments (
      tenant_id, ref, nvocc, nvocc_booking_id, mode, booking_type,
      booking_party_id, customer_id, customer_name, principal, free_days_origin, free_days_dest,
      agent_ref, agent_name,
      shipper, consignee, notify_party,
      origin, port_of_loading, destination, fpod,
      vessel_id, vessel_name, voyage_no, pol_etd, etd, pod_eta, eta,
      mbl_no, hbl_no, hbl_freight_terms, line_name,
      container_type, number_of_containers, size_of_container,
      commodity, hs_code, packages, package_type, gross_weight_kg, net_weight_kg, volume_m3,
      hazmat_status, msds_path, customer_reference, cfs_name,
      is_test, sales_owner_id, created_at, workflow_status)
    values (
      b.tenant_id, b.booking_ref, true, b.id, 'Sea FCL', b.direction,
      public.try_uuid(b.booking_party_id), b.booking_party_id, b.booking_party_name,
      coalesce(nullif(btrim(b.principal), ''), 'Kinetic Line'), b.free_days_origin, b.free_days_dest,
      v_agent, (select coalesce(p.display_name, p.legal_name) from public.parties p where p.id = v_agent),
      b.shipper, b.consignee, b.notify_party,
      coalesce(nullif(b.port_of_receipt, ''), nullif(b.pol, '')), nullif(b.pol, ''), nullif(b.pod, ''), nullif(b.final_place_of_discharge, ''),
      public.try_uuid(b.vessel_id), b.vessel_name, nullif(b.voyage_no, ''), b.etd, b.etd, b.eta, b.eta,
      b.mbl_no, b.hbl_no, b.freight_terms, b.shipping_line,
      b.container_type, b.number_of_containers, b.size_of_container,
      nullif(b.commodity, ''), b.hs_code, nullif(b.packages, 0)::text, b.package_type, nullif(b.gross_weight_kg, 0)::text, b.net_weight_kg, b.measurement_m3,
      b.hazmat_status, b.msds_path, b.customer_reference, b.cfs,
      b.is_test, b.sales_owner_id, b.created_at, case when b.workflow_status = 'Hold' then 'On Hold' else 'Booked' end)
    returning id into v_ff;

    -- one empty container row per box booked (the number of boxes, else the container count)
    v_n := greatest(coalesce(nullif(substring(coalesce(b.number_of_containers, '') from '\d+'), '')::int, b.container_qty, 1), 1);
    for i in 1..least(v_n, 200) loop
      insert into public.ff_containers (tenant_id, ff_shipment_id, size_type) values (b.tenant_id, v_ff, b.container_type);
    end loop;
  end loop;

  -- boxes already allocated from the fleet fill those rows (same path as a new allocation)
  update public.booking_containers bc set seal_no = bc.seal_no
   where bc.released_at is null and exists (select 1 from public.ff_shipments f where f.nvocc_booking_id = bc.booking_id);

  perform set_config('app.kl_twin', '', true);
end $backfill$;
