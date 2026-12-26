-- Undo 3749: both switches off again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.kl_settings set value = 'false'::jsonb, updated_by = 'migration 3749 undo' where key in ('bl_approval_screen', 'bl_si_compare');
delete from public._functions_before where migration = 3749;
notify pgrst, 'reload schema';
