-- Undo 3917: the links between purchase bills and sales invoices go; the bills, the sales invoices and the job order a bill was put on stay. A job order is closed as before, with or without a purchase bill.
-- Put the website before it back first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3917 and signature = '(done)') then raise exception '3917 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3917 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_bill_sales_sync on public.cfs_bills; drop trigger cfs_bill_sales_sync on public.cfs_invoices; drop trigger cfs_bill_sales_sync on public.cfs_invoice_containers;
drop function public.cfs_bill_sales_sync(); drop function public._cfs_bill_sales_auto(uuid);
drop function public.cfs_bill_links(uuid, uuid); drop function public.cfs_bill_link_choices(uuid, uuid); drop function public.cfs_bill_link_set(uuid, uuid, boolean); drop function public.cfs_link_gaps();
drop table public.cfs_bill_sales;
delete from public._functions_before where migration = 3917;
notify pgrst, 'reload schema';
