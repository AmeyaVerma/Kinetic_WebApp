-- Undo 0408. Removes the delivery type and scan type (scanning stays as the on/off flag).
drop trigger if exists cfs_container_scan_sync on public.cfs_containers;
drop function if exists public.cfs_container_scan_sync();
alter table public.cfs_containers drop constraint if exists cfs_cont_scan_type_chk, drop constraint if exists cfs_cont_delivery_type_chk;
alter table public.cfs_containers drop column if exists scan_type, drop column if exists delivery_type;
alter table public.cfs_job_orders drop constraint if exists cfs_jo_delivery_type_chk;
alter table public.cfs_job_orders drop column if exists delivery_type;
