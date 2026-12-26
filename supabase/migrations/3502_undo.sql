-- Undo 3502. What was typed on the BLs stays in bls.current_fields.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_bl_save(uuid, jsonb, jsonb), public.kl_bl_checks(uuid);
delete from public._functions_before where migration = 3502 and signature = '(done)';
