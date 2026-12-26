-- A second run stops here and changes nothing; 3804_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3804 and signature = '(done)') then raise exception '3804 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3804 (Siddharth, 26 Dec 2026): the customer sheet on the home page of the RKS customer portal, open bookings only. After 3803.
-- The same columns staff send in the Customer sheet (DSR). Only the customer's own bookings: the list comes from rks_portal_shipments().
-- Steps are sent by their code for the few the sheet has words for (src/lib/latestUpdate.ts); invoices, payments, job orders and the MBL never leave.
create or replace function public.rks_portal_sheet() returns jsonb language sql stable security definer set search_path to 'public' as $$
  with mine as (
    select s.*, coalesce(nullif(substring(s.number_of_containers from '^\s*([0-9]+)'), '')::int, 0) booked
      from public.rks_portal_shipments() x join public.ff_shipments s on s.id = x.id
     where public.is_rks_tenant(s.tenant_id) and s.booking_type in ('Import', 'Export') and not coalesce(s.lc_closed, false) and s.closed_at is null
       and coalesce(s.workflow_status, '') <> 'Cancelled' and coalesce(s.hold_reason, '') not like 'Cancelled by customer%'
  ), box as (
    select c.ff_shipment_id id, count(*)::int n, count(c.empty_dropoff_on)::int back,
           jsonb_agg(jsonb_build_object('discharged_on', c.discharged_on, 'port_out_on', c.port_out_on, 'fpod_in_on', c.fpod_in_on, 'fpod_out_on', c.fpod_out_on, 'cfs_in_on', c.cfs_in_on,
             'cfs_out_on', c.cfs_out_on, 'empty_dropoff_on', c.empty_dropoff_on, 'empty_pickup_on', c.empty_pickup_on, 'gate_in_on', c.gate_in_on)) boxes
      from public.ff_containers c join mine on mine.id = c.ff_shipment_id group by 1
  ), tick as (
    select t.ff_shipment_id id, jsonb_agg(jsonb_build_object('code', l.code, 'on', t.done_on)) ticks
      from public.ff_lifecycle_ticks t join mine on mine.id = t.ff_shipment_id join public.lifecycle_steps l on l.id = t.step_id
     where t.unticked_at is null and not coalesce(t.skipped, false) and l.code in ('imp_request', 'imp_booking_confirmed', 'imp_stuffing', 'imp_on_board', 'imp_bl_draft', 'imp_bl_confirm', 'imp_bl_final', 'imp_odex_filing',
       'imp_arrival_notice', 'imp_discharged', 'imp_port_out', 'imp_fpod_arrived', 'imp_cfs_in', 'imp_obl_received', 'imp_odex', 'imp_do_received', 'imp_do_release_cha', 'imp_cfs_out', 'imp_empty_drop',
       'exp_request', 'exp_line_confirmed', 'exp_etd_vessel', 'exp_empty_pickup', 'exp_stuffing', 'exp_si', 'exp_vgm', 'exp_bl_draft', 'exp_bl_approved', 'exp_sb', 'exp_gate_in', 'exp_leo', 'exp_sailed', 'exp_bl_released', 'exp_arrived_fpod')
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('ref', m.ref, 'type', m.booking_type, 'country', upper(coalesce(nullif(btrim(p.country), ''), 'Other')),
      'booking_no', nullif(btrim(m.line_booking_no), ''), 'hbl_no', nullif(btrim(m.hbl_no), ''), 'containers', nullif(coalesce(b.n, m.booked), 0),
      'party', case when m.booking_type = 'Import' then m.shipper else m.consignee end, 'pol', coalesce(nullif(m.port_of_loading, ''), m.origin), 'pod', m.destination, 'fpod', coalesce(nullif(m.fpod, ''), m.destination),
      'line', m.line_name, 'vessel', m.vessel_name, 'voyage', m.voyage_no, 'etd', coalesce(m.pol_etd::date, m.etd::date), 'eta', coalesce(m.pod_eta::date, m.eta::date),
      'on_hold', coalesce(m.on_hold, false), 'hold_line', case when m.on_hold then public._portal_hold_line(m.hold_reason) end,
      'remark', nullif(btrim(m.customer_sheet_remark), ''), 'ticks', coalesce(t.ticks, '[]'), 'boxes', coalesce(b.boxes, '[]'))
      order by coalesce(m.pol_etd::date, m.etd::date) nulls last, m.ref), '[]')
    from mine m left join box b on b.id = m.id left join tick t on t.id = m.id
    left join lateral (select q.country from public.sea_ports q where q.id = case when m.booking_type = 'Import' then m.port_of_loading_id else m.destination_port_id end
        or lower(q.name) = lower(case when m.booking_type = 'Import' then m.port_of_loading else m.destination end)
        order by (q.id = case when m.booking_type = 'Import' then m.port_of_loading_id else m.destination_port_id end) desc nulls last, q.created_at limit 1) p on true
   -- an import with every empty back is finished, as on the staff sheet
   where not (m.booking_type = 'Import' and coalesce(b.back, 0) > 0 and b.back >= greatest(b.n, m.booked)) $$;
revoke all on function public.rks_portal_sheet() from public, anon;
grant execute on function public.rks_portal_sheet() to authenticated;
insert into public._functions_before (migration, signature, body) values (3804, '(done)', 'select 1');
notify pgrst, 'reload schema';
