-- Undo 3502. What was typed on the BLs stays in bls.current_fields.
drop function if exists public.kl_bl_save(uuid, jsonb, jsonb), public.kl_bl_checks(uuid);
delete from public._functions_before where migration = 3502 and signature = '(done)';
