-- Undo 3812 (after undoing 3830 and 3824 to 3820): every function as it was. Logins, papers and the activity record stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3812 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3812;
notify pgrst, 'reload schema';
