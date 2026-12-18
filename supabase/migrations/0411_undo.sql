-- Undo 0411. Drops the bill lines and the bill GST split (each bill keeps its subtotal, GST and total).
drop function if exists public.cfs_save_bill(jsonb, jsonb);
drop table if exists public.cfs_bill_lines;
alter table public.cfs_bills drop constraint if exists cfs_bills_gst_mode_chk;
alter table public.cfs_bills drop column if exists gst_mode, drop column if exists cgst, drop column if exists sgst, drop column if exists igst;
