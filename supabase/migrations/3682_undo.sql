-- Undo 3682: the function bodies as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3682 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_booking_glance(uuid);
delete from public._functions_before where migration = 3682;
notify pgrst, 'reload schema';
