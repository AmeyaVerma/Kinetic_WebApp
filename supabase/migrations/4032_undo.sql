-- Undo 4032: every list reads as before (all proformas made here count as owed again). No record was changed, so nothing is lost. Before or after the website goes back.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4032 and signature = '(done)') then raise exception '4032 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4032 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 4032;
drop function public._rks_owed_held(uuid), public._rks_pf_hold(uuid, uuid), public._is_freight_line(text);
notify pgrst, 'reload schema';
