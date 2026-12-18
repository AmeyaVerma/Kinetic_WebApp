-- 0670 (Wave 3, B15): the RKS bookings list showed "Open" for one booking where every other showed Booked or Hold. Not applied by DEV 25.
-- The list's "Open" word is derived from the lifecycle (2 or more steps ticked, not closed) and stays; a STORED workflow_status of "Open" is the stray.
-- Step 1, dry run (run this first, and show the list to Ameya): which RKS rows hold a stored status outside the allowed set.
--   select id, ref, workflow_status from public.ff_shipments
--    where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and workflow_status is not null
--      and workflow_status not in ('Booked','Hold','Closed','Cancelled','Completed');
-- Step 2, after Ameya's yes (the live-data change): put those rows back to Booked, then make the 0548 rule binding for old rows too.
update public.ff_shipments set workflow_status = 'Booked'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and workflow_status is not null
   and workflow_status not in ('Booked','Hold','Closed','Cancelled','Completed');
alter table public.ff_shipments validate constraint ff_shipments_rks_status_chk;
