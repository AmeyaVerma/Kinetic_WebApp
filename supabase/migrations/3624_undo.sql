-- Undo 3624: the functions as they were
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3624 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3624;
drop function if exists public._kl_portal_money(), public._kl_portal_doc_ok(uuid, text);
notify pgrst, 'reload schema';
