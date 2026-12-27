-- Undo 3908. It stops while an advance is recorded: money must not lose its rules. Void nothing for this: keep 3908, or keep the rows elsewhere and take them out first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3908 and signature = '(done)') then raise exception '3908 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_advances) then raise exception 'Advances are recorded, so 3908 stays. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3908 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
alter table public.cfs_receipts drop constraint cfs_receipts_mode_check, add constraint cfs_receipts_mode_check check (mode in ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other')), drop column advance_id;
drop function public.cfs_advances_left(uuid);
drop table public.cfs_advances;
drop function public.cfs_advance_before(); drop function public._cfs_advance_left(uuid);
delete from public._functions_before where migration = 3908;
notify pgrst, 'reload schema';
