-- Proof for 1120-1123 (Part B). Read only: run after applying, as a check. Nothing here changes data.
-- 1120: the upload tick is switched off (expect true)
select position('if false and v_date <= v_today' in pg_get_functiondef('public.ff_doc_step_date_trg'::regproc)) > 0 as upload_tick_off;
-- 1121: one Arrived at FPOD step next to each Discharged at POD step (expect the two counts equal per company)
select t.name, count(*) filter (where st.code = 'imp_discharged') discharged_steps, count(*) filter (where st.code = 'imp_fpod_arrived') fpod_steps
  from public.lifecycle_steps st join public.tenants t on t.id = st.tenant_id
 where st.code in ('imp_discharged', 'imp_fpod_arrived') group by t.name;
-- 1121: the step shows only where FPOD differs from POD (expect no row)
select f.ref from public.ff_shipments f
 where f.booking_type = 'Import' and f.deleted_at is null and not public.ff_fpod_differs(f.fpod, f.destination)
   and exists (select 1 from public.ff_steps_raw(f.id) st where st.code = 'imp_fpod_arrived');
-- 1122: open import bookings whose POD ETA has no planned date on Discharged at POD (expect no row, unless the step is already ticked)
select f.ref, f.pod_eta from public.ff_shipments f
 where f.booking_type = 'Import' and f.deleted_at is null and not coalesce(f.lc_closed, false) and f.pod_eta is not null and public.ff_rules_tenant(f.tenant_id)
   and exists (select 1 from public.ff_steps_raw(f.id) st where st.code = 'imp_discharged')
   and not exists (select 1 from public.ff_step_dates d where d.ff_shipment_id = f.id and d.step_code = 'imp_discharged' and d.step_date is not null)
   and public._ff_tick_date(f.id, 'imp_discharged') is null;
-- 1123: free days start per booking, first 20 open imports with free days (look: start is POD or FPOD arrival, never a future date)
select f.ref, f.destination pod, f.fpod, r.discharged_on as free_days_start, r.free_ends_on, r.risk
  from public._detention_rows((select id from public.tenants where name ilike 'rks%' limit 1)) r join public.ff_shipments f on f.id = r.ff_id
 where r.risk <> 'Returned' order by r.risk_rank limit 20;
