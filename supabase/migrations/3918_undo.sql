-- Undo 3918: any GST rate can be saved on a charge again, and a credit note is decided by whoever has the approvals tick. No data is touched.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3918 and signature = '(done)') then raise exception '3918 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3918 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_charge_gst_18 on public.cfs_charges; drop function public.cfs_charge_gst_18();
delete from public._functions_before where migration = 3918;
