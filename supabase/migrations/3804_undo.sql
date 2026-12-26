-- Undo 3804.
drop function if exists public.rks_portal_sheet();
delete from public._functions_before where migration = 3804;
notify pgrst, 'reload schema';
