-- 0553 (RKS audit G3): POD ETD on the booking (vessel section of the new booking form). WRITTEN AND PROVED, NOT APPLIED to live.
alter table public.ff_shipments add column if not exists pod_etd timestamptz;
