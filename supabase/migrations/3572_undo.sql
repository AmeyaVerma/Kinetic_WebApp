-- Undo 3572: nothing. Putting the counter back would hand out a number that is in use.
delete from public._functions_before where migration = 3572 and signature = '(done)';
