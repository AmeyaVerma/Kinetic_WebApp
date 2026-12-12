-- 0801 (M6 items 40, 152: "store ETD where it's missing") DRY RUN. Changes nothing: it only lists. Run it first; 0802 makes the change.
-- WRITTEN, NOT APPLIED to live. Needs 0800 (rks_ist_date).
--
-- The booking form keeps the dates in pol_etd (POL ETD) and pod_eta (POD ETA). The older etd / eta columns are empty on the live
-- bookings (F129), and some older reads (agent average transit in 0633, reports) still use them. 0802 fills:
--   etd     <- pol_etd,                       where etd is empty
--   eta     <- pod_eta,                       where eta is empty
--   pol_etd <- the "ETD / vessel confirmed" step date (exp_etd_vessel), else the voyage's POL ETD, where pol_etd is empty
--   pod_eta <- the voyage's POD ETA, where pod_eta is empty
-- A closed booking (period locked) is left alone and listed with "left alone: closed".
-- Columns: booking, direction, field, old value, new value, source, action.
with b as (
  select s.id, s.ref, s.booking_type, s.etd, s.eta, public.rks_ist_date(s.pol_etd) as pol_etd, public.rks_ist_date(s.pod_eta) as pod_eta,
         (coalesce(s.lc_closed, false) and s.period_unlocked_at is null) as locked,
         (select d.step_date from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code = 'exp_etd_vessel') as step_etd,
         v.pol_etd as voy_etd, v.pod_eta as voy_eta
    from public.ff_shipments s
    left join public.vessel_voyages v on v.id = s.voyage_id
   where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
),
c as (
  select ref, booking_type, 'pol_etd' as field, null::date as old_value, coalesce(step_etd, voy_etd) as new_value,
         case when step_etd is not null then 'ETD step date' else 'voyage POL ETD' end as source, locked
    from b where pol_etd is null and coalesce(step_etd, voy_etd) is not null
  union all
  select ref, booking_type, 'pod_eta', null, voy_eta, 'voyage POD ETA', locked from b where pod_eta is null and voy_eta is not null
  union all
  select ref, booking_type, 'etd', null, coalesce(pol_etd, step_etd, voy_etd), 'POL ETD', locked from b where etd is null and coalesce(pol_etd, step_etd, voy_etd) is not null
  union all
  select ref, booking_type, 'eta', null, coalesce(pod_eta, voy_eta), 'POD ETA', locked from b where eta is null and coalesce(pod_eta, voy_eta) is not null
  union all
  select ref, booking_type, 'etd', null, null, 'no ETD anywhere', locked from b where etd is null and coalesce(pol_etd, step_etd, voy_etd) is null
)
select ref as booking, booking_type as direction, field, old_value, new_value, source,
       case when new_value is null then 'nothing to fill' when locked then 'left alone: closed' else 'will fill' end as action
  from c order by ref, field;

-- counts
select 'bookings with no etd' as what, count(*) from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false) and s.etd is null
union all select 'bookings with no pol_etd', count(*) from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false) and s.pol_etd is null
union all select 'bookings with no eta', count(*) from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false) and s.eta is null
union all select 'bookings with no pod_eta', count(*) from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false) and s.pod_eta is null;
