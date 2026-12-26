-- Undo 3699: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3699 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
update public.kl_settings set value = 'false'::jsonb, updated_by = 'undo 3699' where key in ('booking_top', 'nv_booking_top', 'nv_glance', 'pass_to', 'next_move', 'alerts_by_job', 'booking_lists', 'sailing_dates', 'nv_history', 'hide_records', 'booking_small', 'hold_reasons', 'invoicing_tab_tick', 'done_motion');
delete from public._functions_before where migration = 3699;
notify pgrst, 'reload schema';
