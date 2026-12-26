-- Undo 3565
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.kl_mnr_boxes(uuid), public._kl_mnr_boxes(uuid, uuid);
delete from public._functions_before where migration = 3565 and signature = '(done)';
