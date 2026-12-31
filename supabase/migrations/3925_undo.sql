-- Undo 3925: a proforma and a tax invoice can be made without the BL again. Nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin if not exists (select 1 from public._functions_before where migration = 3925 and signature = '(done)') then raise exception '3925 is not there. Nothing was changed.'; end if; end $u$;
drop trigger cfs_invoices_needs_bl on public.cfs_invoices; drop trigger cfs_jo_files_keep_bl on public.cfs_jo_files;
drop function public.cfs_invoice_needs_bl(); drop function public.cfs_jo_file_keep_bl(); drop function public._cfs_has_bl(uuid);
delete from public._functions_before where migration = 3925;
notify pgrst, 'reload schema';
