-- Undo 3711 (after undoing 3720 and 3714 to 3712): the customer sees no NVOCC bookings; the empty helpers of 3700 are back.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3711 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._kl_portal_box_days(uuid), public._kl_portal_do_sent(uuid);
delete from public._functions_before where migration = 3711;
notify pgrst, 'reload schema';
