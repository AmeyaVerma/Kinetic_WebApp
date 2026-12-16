-- 1221 (MNR panel M3, Siddharth 16 Dec): the data behind the MNR page (/mnr-tracking). Read only, RKS only, no money.
-- rks_mnr_boxes(): one row per container of every open booking (not closed, not deleted, not a TEST booking, not a consol child), Import and Export.
--   Booking fields (route, customer, line, ETD/ETA, the date the booking sailed, the gate-in cut-off, the line's export free days at POL),
--   the box's own dates, whether it has an EIR copy and a damage flag, and the free-days clock from the same rows Home and the booking Overview read
--   (_detention_rows: clock start, ends on, days left, days over). The amount columns of _detention_rows are NOT returned.
-- Who: staff who can read bookings (can_read_ff), same gate as rks_free_days_staff. No new access box is added.
-- Stages, filters, the colours and the Excel file are worked out on the screen. Undo: 1221_undo.sql.
create or replace function public.rks_mnr_boxes()
returns table(ff_id uuid, ref text, booking_type text, customer text, shipper text, line_name text, pol text, pod text, cfs_name text,
  etd date, eta date, sailed_on date, arrived_fpod_on date, cutoff_on date, export_free_days_pol integer,
  container_id uuid, container_no text, size_type text,
  port_in_on date, port_out_on date, cfs_in_on date, cfs_out_on date, empty_return_on date,
  empty_pickup_on date, stuffed_on date, gate_in_on date, loaded_on date,
  has_eir boolean, damage boolean,
  clock_from date, free_days integer, free_ends_on date, days_left integer, over_days integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or auth.uid() is null or not public.can_read_ff() or not public.ff_rules_tenant(v_ten) or not public.is_rks_tenant(v_ten) then return; end if;
  return query
  with det as (select d.* from public._detention_rows(v_ten, false) d)
  select f.id, f.ref, f.booking_type, f.customer_name, f.shipper, f.line_name, f.port_of_loading, f.destination, f.cfs_name,
         coalesce(f.pol_etd, f.etd)::date, coalesce(f.fpod_eta, f.pod_eta, f.eta)::date,
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t join public.ff_steps_for(f.id) s on s.id = t.step_id
           where t.ff_shipment_id = f.id and t.unticked_at is null and s.code in ('imp_on_board', 'exp_sailed')),
         (select max(t.done_on)::date from public.ff_lifecycle_ticks t
           where t.ff_shipment_id = f.id and t.unticked_at is null and t.step_name ilike 'Arrived at FPOD%'),
         f.planned_cy_cutoff::date, l.export_free_days_pol,
         c.id, c.container_no, c.size_type,
         c.discharged_on, c.port_out_on, c.cfs_in_on, c.cfs_out_on, c.empty_dropoff_on,
         c.empty_pickup_on, c.stuffed_on, c.gate_in_on, c.sailed_on,
         c.eir_file is not null, c.damage,
         case when f.booking_type = 'Import' then d.discharged_on end, d.free_days, d.free_ends_on, d.days_left, d.over_days
    from public.ff_shipments f
    join public.ff_containers c on c.ff_shipment_id = f.id
    left join public.lines l on l.id = f.line_id
    left join lateral (select x.* from det x where x.ff_id = f.id and coalesce(x.container_no, '') = coalesce(c.container_no, '') limit 1) d on f.booking_type = 'Import'
   where f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and f.parent_id is null
     and not coalesce(f.lc_closed, false) and f.booking_type in ('Import', 'Export')
   order by f.ref, c.created_at;
end $$;
revoke all on function public.rks_mnr_boxes() from public, anon;
grant execute on function public.rks_mnr_boxes() to authenticated;
