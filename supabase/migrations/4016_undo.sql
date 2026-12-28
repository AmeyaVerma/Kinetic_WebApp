-- Undo 4016: every invoice of the booking has to be paid before the DO goes, as before. A DO released meanwhile stays released.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4016 and signature = '(done)') then raise exception '4016 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4016 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public._do_extra_open(uuid), public._do_extra_local(uuid), public._do_has_thc(uuid), public._do_local_bill(uuid);
delete from public._functions_before where migration = 4016;
notify pgrst, 'reload schema';
