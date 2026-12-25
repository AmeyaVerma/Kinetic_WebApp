-- Undo 2473.
begin;
drop trigger if exists cfs_jo_master_fill on public.cfs_job_orders;
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_voyages;
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_vessels;
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_lines;
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_parties;
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_customers;
drop function if exists public.cfs_jo_master_fill();
drop function if exists public.cfs_master_to_jobs();
commit;
