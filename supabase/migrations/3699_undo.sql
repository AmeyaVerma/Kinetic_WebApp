-- Undo 3699: the function bodies as they were.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3699 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
update public.kl_settings set value = 'false'::jsonb, updated_by = 'undo 3699' where key in ('booking_top', 'nv_booking_top', 'nv_glance');
delete from public._functions_before where migration = 3699;
notify pgrst, 'reload schema';
