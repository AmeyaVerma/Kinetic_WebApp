-- Undo 3503. The columns, and the file chosen, stay; nothing is deleted.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
alter table public.company_settings drop constraint if exists kl_bl_backside_both;
delete from public._functions_before where migration = 3503 and signature = '(done)';
