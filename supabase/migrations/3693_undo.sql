-- Undo 3693: the function bodies as they were.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3693 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger if exists zz_no_direct_delete on public.ff_rate_lines; drop trigger if exists zz_no_direct_delete on public.ff_containers; drop trigger if exists zz_no_direct_delete on public.soa_agent_extras;
drop trigger if exists zz_no_direct_delete on public.kl_slot_rates; drop trigger if exists zz_no_direct_delete on public.booking_charges; drop function if exists public.no_direct_delete();
delete from public._functions_before where migration = 3693;
notify pgrst, 'reload schema';
