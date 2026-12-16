-- 1241 (MNR, Siddharth 16 Dec): every open booking shows on the MNR page, not only the ones that already have container rows.
-- Why: 1221 joined ff_containers with an inner join, so on 16 Dec only 11 of 46 open imports and 4 of 7 open exports showed.
-- What changes in rks_mnr_boxes():
--   * ff_containers is a LEFT join: a booking with no container rows comes back as ONE row whose container columns are all null
--     (container_id null). The page shows it as "No containers added".
--   * three new booking columns so that row can still say what was booked: booking_containers (number_of_containers),
--     booking_size (size_of_container), booking_ctype (container_type). Text, as stored.
--   * nothing else: same who-can-read gate (can_read_ff, RKS only), same open-booking rule, still no amount column.
-- The return type changes, so the function is dropped and made again (CREATE OR REPLACE cannot add columns).
-- Read only: no table, row or data is changed. Undo: 1241_undo.sql (puts the 1221 version back). Check: 1241_proof.sql.
drop function if exists public.rks_mnr_boxes();
create or replace function public.rks_mnr_boxes()
returns table(ff_id uuid, ref text, booking_type text, customer text, shipper text, line_name text, pol text, pod text, cfs_name text,
  booking_containers text, booking_size text, booking_ctype text,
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
         f.number_of_containers, f.size_of_container, f.container_type,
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
    left join public.ff_containers c on c.ff_shipment_id = f.id
    left join public.lines l on l.id = f.line_id
    left join lateral (select x.* from det x where x.ff_id = f.id and coalesce(x.container_no, '') = coalesce(c.container_no, '') limit 1) d on f.booking_type = 'Import' and c.id is not null
   where f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and f.parent_id is null
     and not coalesce(f.lc_closed, false) and f.booking_type in ('Import', 'Export')
   order by f.ref, c.created_at nulls first;
end $$;
revoke all on function public.rks_mnr_boxes() from public, anon;
grant execute on function public.rks_mnr_boxes() to authenticated;
