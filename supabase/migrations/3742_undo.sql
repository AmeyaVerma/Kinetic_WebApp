-- Undo 3742. Alerts open the Approvals page again; the address that older alerts carry leads there too.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3742 and signature <> '(done)' loop execute r.body; end loop; end $u$;
drop function if exists public._kl_approval_link(uuid, text, uuid);
delete from public._functions_before where migration = 3742;
notify pgrst, 'reload schema';
