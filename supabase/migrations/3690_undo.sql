-- Undo 3690: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3690 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_booking_history(uuid, integer), public._kl_change_lines(text, text, jsonb, jsonb), public._kl_named(text, text), public._kl_legs_words(jsonb);
drop index if exists public.audit_log_nv_booking_idx;
delete from public._functions_before where migration = 3690;
notify pgrst, 'reload schema';
