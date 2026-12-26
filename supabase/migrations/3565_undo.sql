-- Undo 3565
drop function if exists public.kl_mnr_boxes(uuid), public._kl_mnr_boxes(uuid, uuid);
delete from public._functions_before where migration = 3565 and signature = '(done)';
