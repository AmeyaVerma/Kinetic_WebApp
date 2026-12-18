-- 1003  Kinetic NVOCC (P2): PREVIEW of giving the live boxes a fleet status from the old containers.status text.
-- Needs 1000 and 1002. Read only as written: the two selects are previews; the UPDATE is commented out for Siddharth
-- to decide (prompt: never touch live data). Adapted from the pack draft sql/009.
--
-- Live Kinetic fleet on 10 Dec 2026 (read only): 344 boxes
--   Gate In Empty 124 · Loaded Full 126 (4 of them marked Off Hire) · Pickup by Shipper 48 · Gate In Full 36
--   AVAILABLE 2 · UNDER REPAIRE 2 · no status 6 (all Off Hire)
--   20 FT type HD 330, 20 FT GP 1, 40 FT REF 13.  No box has a CSC expiry.  No box has a per diem.
--   4 numbers fail the ISO 6346 check digit: ECMU1663477, FORU2021165, SCLU7809927, XXXU1516961.

-- PREVIEW
select c.status as old_status, c.hire_status,
       case
         when c.hire_status = 'Off Hire' and c.status is null then 'off_hire'
         when c.hire_status = 'Off Hire' then 'REVIEW: off hire but ' || c.status
         when c.status = 'AVAILABLE' then 'available'
         when c.status = 'Gate In Empty' then 'empty_returned'      -- waits for a survey before it is available
         when c.status = 'Pickup by Shipper' then 'empty_out'
         when c.status = 'Gate In Full' then 'full_in'
         when c.status = 'Loaded Full' then 'on_vessel'
         when c.status = 'UNDER REPAIRE' then 'damaged'
         else 'REVIEW: ' || coalesce(c.status, 'no status') end as new_fleet_status,
       count(*) as boxes
  from public.containers c
 where public.kl_tenant(c.tenant_id)
 group by 1, 2, 3
 order by boxes desc;

-- Boxes whose number fails ISO 6346 (fix the number or confirm it is right before go-live)
select container_no from public.containers c where public.kl_tenant(c.tenant_id) and not public.iso6346_valid(c.container_no);

-- APPLY (after the preview is agreed). Writes a system 'import' event per box so every box has a history.
-- begin;
-- with m as (
--   select c.id, case
--       when c.hire_status = 'Off Hire' and c.status is null then 'off_hire'
--       when c.status = 'AVAILABLE' then 'available'
--       when c.status = 'Gate In Empty' then 'empty_returned'
--       when c.status = 'Pickup by Shipper' then 'empty_out'
--       when c.status = 'Gate In Full' then 'full_in'
--       when c.status = 'Loaded Full' then 'on_vessel'
--       when c.status = 'UNDER REPAIRE' then 'damaged' end as fs
--   from public.containers c where public.kl_tenant(c.tenant_id) and c.fleet_status is null)
-- update public.containers c set fleet_status = m.fs, last_event_at = coalesce(c.last_activity_date::timestamptz, now())
--   from m where m.id = c.id and m.fs is not null;
-- -- Boxes out on a booking (empty_out, full_in, on_vessel) also need booking_containers rows. Match them from
-- -- bookings.container_nos (live array column) and insert with picked_at = booking_date; review the leftovers by hand.
-- commit;
