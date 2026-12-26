-- Undo 3567
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3567 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3567;
delete from public.kl_settings where key = 'customers_no_mbl';
drop function if exists public.hide_mbl_rule(uuid);
