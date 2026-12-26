-- Undo 3706: the Everything page's counts. The function is new, so nothing else changes.
drop function if exists public.md_everything();
delete from public._functions_before where migration = 3706;
notify pgrst, 'reload schema';
