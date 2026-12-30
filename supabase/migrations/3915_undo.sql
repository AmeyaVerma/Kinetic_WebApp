-- Undo 3915: the seven functions as they were, the new checks and the two "remove" functions gone. Boxes and lots removed meanwhile stay removed; the history keeps them.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 3915 and signature = '(done)') then raise exception '3915 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3915 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger cfs_lot_guard on public.cfs_lots;
drop trigger cfs_jo_papers_check on public.cfs_job_orders;
drop function public.cfs_lot_guard();
drop function public.cfs_jo_papers_check();
drop function public.cfs_lot_remove(uuid);
drop function public.cfs_box_remove(uuid, text);
drop function public._cfs_voyage_words(date, date, text, text, date, date, text, text);
delete from public._functions_before where migration = 3915;
