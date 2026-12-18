-- 1292 (MNR, Siddharth 18 Dec): "in the mnr panel the search bar should not only search by booking and container no. but also by hbl and mbl no."
-- and "make it look like we go inside the booking but keep only the dates there w respective container info".
-- What changes in rks_mnr_boxes(): ten columns added at the end, nothing else.
--   booking: hbl_no, mbl_no, vessel_name, voyage_no (so MNR can search HBL/MBL and its booking view can show them)
--   container: seal_no, custom_seal_no, gross_weight_kg, packages, return_depot, transporter (the container info on the MNR booking view)
-- Same gate (can_read_ff + ff_rules_tenant, RKS and Kinetic as in 1264), same open-booking rule, same order, still no amount column.
-- The return type changes, so the function is dropped and made again. Read only: no table, row or data changes.
-- Undo: 1292_undo.sql (puts the 1264 version back). Check: 1292_proof.sql.
drop function if exists public.rks_mnr_boxes();
create or replace function public.rks_mnr_boxes()
returns table(ff_id uuid, ref text, booking_type text, customer text, shipper text, line_name text, pol text, pod text, cfs_name text,
  booking_containers text, booking_size text, booking_ctype text,
  etd date, eta date, sailed_on date, arrived_fpod_on date, cutoff_on date, export_free_days_pol integer,
  container_id uuid, container_no text, size_type text,
  port_in_on date, port_out_on date, cfs_in_on date, cfs_out_on date, empty_return_on date,
  empty_pickup_on date, stuffed_on date, gate_in_on date, loaded_on date,
  has_eir boolean, damage boolean,
  clock_from date, free_days integer, free_ends_on date, days_left integer, over_days integer,
  hbl_no text, mbl_no text, vessel_name text, voyage_no text,
  seal_no text, custom_seal_no text, gross_weight_kg numeric, packages text, return_depot text, transporter text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or auth.uid() is null or not public.can_read_ff() or not public.ff_rules_tenant(v_ten) then return; end if; -- 1264: RKS and Kinetic
  return query
  with det as (select d.* from public._detention_rows(v_ten, false) d)
  select f.id, f.ref, f.booking_type, f.customer_name, f.shipper, f.line_name, f.port_of_loading, f.destination, f.cfs_name,
         f.number_of_containers, f.size_of_container, f.container_type,
         coalesce(f.pol_etd, f.etd)::date, coalesce(f.fpod_eta, f.pod_eta, f.eta)::date,
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t join public.ff_steps_raw(f.id) s on s.id = t.step_id
           where t.ff_shipment_id = f.id and t.unticked_at is null and s.code in ('imp_on_board', 'exp_sailed')),
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t
           where t.ff_shipment_id = f.id and t.unticked_at is null and t.step_name ilike 'Arrived at FPOD%'),
         f.planned_cy_cutoff::date, l.export_free_days_pol,
         c.id, c.container_no, c.size_type,
         c.discharged_on, c.port_out_on, c.cfs_in_on, c.cfs_out_on, c.empty_dropoff_on,
         c.empty_pickup_on, c.stuffed_on, c.gate_in_on, c.sailed_on,
         c.eir_file is not null, c.damage,
         case when f.booking_type = 'Import' then d.discharged_on end, d.free_days, d.free_ends_on, d.days_left, d.over_days,
         f.hbl_no, f.mbl_no, f.vessel_name, f.voyage_no,
         c.seal_no, c.custom_seal_no, c.gross_weight_kg, c.packages, c.return_depot, c.transporter
    from public.ff_shipments f
    left join public.ff_containers c on c.ff_shipment_id = f.id
    left join public.lines l on l.id = f.line_id
    left join lateral (select x.* from det x where x.ff_id = f.id and coalesce(x.container_no, '') = coalesce(c.container_no, '') limit 1) d on f.booking_type = 'Import' and c.id is not null
   where f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and f.parent_id is null
     and not coalesce(f.lc_closed, false) and f.booking_type in ('Import', 'Export')
   order by f.ref, c.created_at nulls first;
end $$;

revoke all on function public.rks_mnr_boxes() from public, anon;
grant execute on function public.rks_mnr_boxes() to authenticated;
