-- Undo 3922: "Other billing" goes. The website before it goes first. It stops while there are entries, so no cost is lost by it.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 3922 and signature = '(done)') then raise exception '3922 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_other_billing) then raise exception 'There are entries in other billing. Copy them out first. Nothing was changed.'; end if;
end $u$;
drop function public.cfs_other_billing_save(jsonb), public.cfs_other_billing_remove(uuid, text);
drop table public.cfs_other_billing;
delete from public._functions_before where migration = 3922;
notify pgrst, 'reload schema';
