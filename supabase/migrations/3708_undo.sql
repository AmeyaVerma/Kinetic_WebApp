-- Undo 3708: the wider NVOCC search. The function is new, so nothing else changes; the screen goes back to its own search.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_nvocc_search(text, int);
delete from public._functions_before where migration = 3708;
notify pgrst, 'reload schema';
