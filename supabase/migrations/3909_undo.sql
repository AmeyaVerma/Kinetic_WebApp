-- Undo 3909. Logins stay as they are now (suspended or active). The record of who suspended whom is kept when there is any.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 3909 and signature = '(done)') then raise exception '3909 is not there. Nothing was changed.'; end if;
  if not exists (select 1 from public.cfs_login_log) then drop table public.cfs_login_log; end if;
end $u$;
drop function public.cfs_set_login(uuid, text, text); drop function public.cfs_people_logins();
delete from public._functions_before where migration = 3909;
notify pgrst, 'reload schema';
