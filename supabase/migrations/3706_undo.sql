-- Undo 3706: the Everything page's counts. The function is new, so nothing else changes.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.md_everything();
delete from public._functions_before where migration = 3706;
notify pgrst, 'reload schema';
