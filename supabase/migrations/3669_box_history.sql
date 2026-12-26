-- A second run stops here and changes nothing; 3669_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3669 and signature = '(done)') then raise exception '3669 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3669 The same history on containers, slots, leases, empty moves, detention bills and repairs (D7). Kinetic uses these; RKS and Kinetic only. The booking's History tab (r2_booking) reads
-- container_events and booking_containers from here.

do $t$ declare t text; begin
  foreach t in array array['kl_slot_rates', 'kl_booking_slot_costs', 'kl_leases', 'kl_lease_boxes', 'kl_empty_moves', 'kl_empty_move_boxes', 'container_events', 'booking_containers', 'container_hire_costs', 'dnd_billing',
    'mnr_jobs', 'mnr_estimates', 'mnr_estimate_lines', 'mnr_estimate_line_costs'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_history', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.money_history_line()', t || '_history', t);
  end loop;
end $t$;

insert into public._functions_before (migration, signature, body) values (3669, '(done)', 'select 1');
notify pgrst, 'reload schema';
