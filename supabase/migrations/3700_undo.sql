-- Undo 3700: the function goes; nothing else was changed.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_my_work();
delete from public._functions_before where migration = 3700;
notify pgrst, 'reload schema';
