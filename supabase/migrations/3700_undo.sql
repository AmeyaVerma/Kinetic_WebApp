-- Undo 3700: the function goes; nothing else was changed.
drop function if exists public.kl_my_work();
delete from public._functions_before where migration = 3700;
notify pgrst, 'reload schema';
