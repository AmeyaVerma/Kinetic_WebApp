-- 0900 (Duet 1977, Siddharth F44): an import has no "Port in" lifecycle step. WRITTEN AND PROVED, NOT APPLIED to live.
-- Switches off the imp_port_in step on the RKS import lists (Sea FCL and Sea LCL). Nothing is deleted:
-- - the step row stays (active = false), so it can be switched back on from the Lifecycle steps master;
-- - ticks already on it stay; the booking page lists them as "switched off" on the bookings that have them;
-- - the containers' port_in_on dates stay.
-- The existing zz_lifecycle_steps_changed trigger recalculates the step count of the bookings on those lists, so "Step n of N"
-- and the next step drop Port in, and Close shipment no longer waits for it.
-- Screens: until this runs, imports still show Port in (the step is still required by the database, so it cannot be hidden early).
update public.lifecycle_steps
   set active = false
 where code = 'imp_port_in'
   and direction = 'Import'
   and public.is_rks_tenant(tenant_id)
   and active;
