-- Undo 0407. Drops the FJ1 masters and the pointer columns (the typed text on job orders stays).
alter table public.cfs_job_orders drop column if exists voyage_id, drop column if exists vessel_id, drop column if exists line_id, drop column if exists consignee_id, drop column if exists shipper_id, drop column if exists cha_id, drop column if exists igm_date;
drop table if exists public.cfs_voyages; drop table if exists public.cfs_vessels; drop table if exists public.cfs_lines; drop table if exists public.cfs_parties;
