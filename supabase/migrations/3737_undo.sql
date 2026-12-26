-- Undo 3737: the three functions as they were and the four triggers gone. Run before the undo of 3736. A VGM copied to a container and the depots corrected stay: they are right.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_kl_vgm_to_box on public.booking_vgm;
drop trigger if exists aa_kl_box_takes_vgm on public.booking_containers;
drop trigger if exists zz_kl_boxes_follow_depot on public.empty_depots;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3737 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_vgm_to_box();
drop function if exists public.kl_box_takes_vgm();
drop function if exists public.kl_boxes_follow_depot();
drop function if exists public._depot_now(uuid);
delete from public._functions_before where migration = 3737;
notify pgrst, 'reload schema';
