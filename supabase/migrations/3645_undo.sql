-- Undo 3645: _rks_owed without the booking, and its readers ask again whether the company is RKS.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3645 and signature not in ('(done)', 'owed') loop execute r.body; end loop;
  drop function if exists public._rks_owed(uuid);
  for r in select body from public._functions_before where migration = 3645 and signature = 'owed' loop execute r.body; end loop;
end $u$;
revoke all on function public._rks_owed(uuid) from public, anon, authenticated;
grant execute on function public._rks_owed(uuid) to service_role;
drop function if exists public._kl_doc_booking(uuid);
delete from public._functions_before where migration = 3645;
notify pgrst, 'reload schema';
