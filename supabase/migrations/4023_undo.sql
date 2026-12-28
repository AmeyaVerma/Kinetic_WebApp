-- Undo 4023: no "Clear booking for reuse". Bookings already cleared stay cleared; their old details stay in Previous use. Put the website back first.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4023 and signature = '(done)') then raise exception '4023 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4023 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4023;
drop function if exists public.booking_clear_for_reuse(uuid, text);
notify pgrst, 'reload schema';
