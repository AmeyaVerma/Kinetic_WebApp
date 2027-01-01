-- Undo 3926: no "Storage paid till" and no check on a second storage invoice. Nothing is lost: the date was never stored. The website before it goes first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin if not exists (select 1 from public._functions_before where migration = 3926 and signature = '(done)') then raise exception '3926 is not there. Nothing was changed.'; end if; end $u$;
drop trigger cfs_storage_follows on public.cfs_invoice_containers; drop trigger cfs_invoices_storage_restore on public.cfs_invoices;
drop function public.cfs_storage_follows(); drop function public.cfs_storage_on_restore(); drop function public.cfs_storage_till(uuid);
drop function public._cfs_storage_charged(public.cfs_invoice_containers); drop function public._cfs_inv_open(public.cfs_invoices);
delete from public._functions_before where migration = 3926;
notify pgrst, 'reload schema';
