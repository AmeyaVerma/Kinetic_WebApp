-- Undo 3823 (after undoing 3830 and 3824): old detention holds no DO, and the portal has no Request DO. Requests already made and an Admin's passes stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3823 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_portal_request_do(text), public.kl_do_asked(), public._kl_old_detention(uuid, uuid, uuid, uuid), public._kl_old_paid(uuid);
delete from public._functions_before where migration = 3823;
notify pgrst, 'reload schema';
