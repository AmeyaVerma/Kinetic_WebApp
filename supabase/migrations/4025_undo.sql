-- Undo 4025: the charge lines are read as before (staff see none of them). Nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare v text; begin
  select body into v from public._functions_before where migration = 4025 and signature = 'view booking_charge_lines';
  if v is null then raise exception '4025 is not there. Nothing was changed.'; end if;
  execute 'create or replace view public.booking_charge_lines with (security_barrier = true) as ' || v;
end $u$;
delete from public._functions_before where migration = 4025;
notify pgrst, 'reload schema';
