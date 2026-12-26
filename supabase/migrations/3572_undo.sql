-- Undo 3572: nothing. Putting the counter back would hand out a number that is in use.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
delete from public._functions_before where migration = 3572 and signature = '(done)';
