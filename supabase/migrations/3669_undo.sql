-- Undo 3669: no more lines are written; the lines already written stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3669 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3669;
do $t$ declare t text; begin
  foreach t in array array['kl_slot_rates', 'kl_booking_slot_costs', 'kl_leases', 'kl_lease_boxes', 'kl_empty_moves', 'kl_empty_move_boxes', 'container_events', 'booking_containers', 'container_hire_costs', 'dnd_billing',
    'mnr_jobs', 'mnr_estimates', 'mnr_estimate_lines', 'mnr_estimate_line_costs'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_history', t);
  end loop;
end $t$;
notify pgrst, 'reload schema';
