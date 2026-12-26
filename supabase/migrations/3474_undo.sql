-- Undo 3474.
drop function if exists public.rks_portal_sheet();
notify pgrst, 'reload schema';
