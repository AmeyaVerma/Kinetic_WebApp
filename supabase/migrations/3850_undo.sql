-- Undo 3850: the staff screens of the agent portal go away and nothing new is sent to agents. Run it before every other undo of this set. What agents sent stays. Agent logins that were made stay too: close them on the agent's page first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3850 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3850;
notify pgrst, 'reload schema';
