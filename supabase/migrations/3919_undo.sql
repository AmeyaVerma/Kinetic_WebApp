-- Undo 3919: the list of every box in CFS OUT needs the website before it. No data is touched.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 3919 and signature = '(done)') then raise exception '3919 is not there. Nothing was changed.'; end if;
end $u$;
drop function public.cfs_out_check_all(date);
delete from public._functions_before where migration = 3919;
notify pgrst, 'reload schema';
