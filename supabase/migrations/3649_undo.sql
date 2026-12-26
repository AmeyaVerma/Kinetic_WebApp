-- Undo 3649: the SOA sheet is for RKS only.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3649 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public._soa_own_port_agent(uuid, uuid), public._soa_sheet(uuid);
delete from public._functions_before where migration = 3649;
notify pgrst, 'reload schema';
