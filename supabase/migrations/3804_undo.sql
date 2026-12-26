-- Undo 3804.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.rks_portal_sheet();
delete from public._functions_before where migration = 3804;
notify pgrst, 'reload schema';
