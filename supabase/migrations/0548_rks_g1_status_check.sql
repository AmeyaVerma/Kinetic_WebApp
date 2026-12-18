-- 0548 (RKS audit G1, B15): RKS bookings can only carry the statuses really used. WRITTEN AND PROVED, NOT APPLIED to live.
-- Used today: none (all 49 RKS rows are NULL; Booked/Open/Closed are derived from the lifecycle). In code: Hold, Cancelled (old rows), Completed, Closed. RKS tenant only.
alter table public.ff_shipments add constraint ff_shipments_rks_status_chk
  check (tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid or workflow_status is null or workflow_status in ('Booked','Hold','Closed','Cancelled','Completed')) not valid;
