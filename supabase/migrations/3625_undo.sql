-- Undo 3625: the functions as they were
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3625 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3625;
delete from public.access_items where key in ('hr.rks.view', 'hr.rks.use') and company_id in (select id from public.tenants where company_kind = 'kinetic');
notify pgrst, 'reload schema';
