-- Undo 3708: the wider NVOCC search. The function is new, so nothing else changes; the screen goes back to its own search.
drop function if exists public.kl_nvocc_search(text, int);
delete from public._functions_before where migration = 3708;
notify pgrst, 'reload schema';
