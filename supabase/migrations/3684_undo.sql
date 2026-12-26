-- Undo 3684: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.rks_my_passes(), public.pass_members(uuid, uuid), public._may_open_booking(uuid, uuid, text);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3684 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_my_passes() from public, anon;
grant execute on function public.rks_my_passes() to authenticated;
-- The column work_items.booking_id stays, so passes of NVOCC bookings made meanwhile are kept.
delete from public._functions_before where migration = 3684;
notify pgrst, 'reload schema';
