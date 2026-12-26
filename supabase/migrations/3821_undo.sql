-- Undo 3821 (after undoing 3830 and 3824 to 3822): the customer sees no NVOCC bookings; the empty helpers of 3810 are back.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3821 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_portal_box_days(uuid), public._kl_portal_do_sent(uuid);
delete from public._functions_before where migration = 3821;
notify pgrst, 'reload schema';
