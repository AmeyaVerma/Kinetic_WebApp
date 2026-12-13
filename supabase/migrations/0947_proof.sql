-- 0947 proof: run after 0947. Changes nothing (ROLLBACK at the end).
BEGIN;
-- 1. the new condition is in rks_alerts (expect true)
select position('in (''haz'', ''hazardous'', ''yes'')' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0 as msds_only_for_haz;
-- 2. the hazard values in use, with how many open bookings have no MSDS (only the Haz rows should now alert)
select coalesce(hazmat_status, '(empty)') as hazmat_status, count(*) as bookings, count(*) filter (where msds_path is null) as no_msds
  from public.ff_shipments where deleted_at is null and not coalesce(is_test, false) and not coalesce(lc_closed, false)
 group by 1 order by 2 desc;
ROLLBACK;
