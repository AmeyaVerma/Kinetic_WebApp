-- Undo 3927: a draft keeps the free days of the moment it was saved. Corrected free days on drafts stay corrected.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ begin if not exists (select 1 from public._functions_before where migration = 3927 and signature = '(done)') then raise exception '3927 is not there. Nothing was changed.'; end if; end $u$;
drop trigger cfs_box_to_draft on public.cfs_containers; drop function public.cfs_box_to_draft(); drop function public._cfs_draft_free_days(public.cfs_containers);
delete from public._functions_before where migration = 3927;
notify pgrst, 'reload schema';
