-- Undo 2240 (Fedrex RKS way). Drops only what 2240 added. Receipts recorded through cfs_receipts are lost; paid_amount on invoices stays as last synced.
drop function if exists public.cfs_make_receipt(uuid);
drop table if exists public.cfs_receipt_docs;
drop trigger if exists cfs_receipts_sync on public.cfs_receipts;
drop function if exists public.cfs_receipts_sync();
drop table if exists public.cfs_receipts;
drop trigger if exists cfs_jo_cancel_guard on public.cfs_job_orders;
drop function if exists public.cfs_jo_cancel_guard();
alter table public.cfs_job_orders drop column if exists cancelled_at, drop column if exists cancel_reason, drop column if exists cancelled_by_name;
alter table public.cfs_containers drop column if exists dsr_remark, drop column if exists dsr_internal;
drop table if exists public.cfs_jo_legs;
drop table if exists public.cfs_jo_steps;
