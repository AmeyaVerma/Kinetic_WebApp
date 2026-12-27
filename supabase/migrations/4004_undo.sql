-- Undo 4004: the Local charges page of RKS shows the rates to customers only, as before. Nothing was saved, so nothing is lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.line_charges_list();
delete from public._functions_before where migration = 4004;
notify pgrst, 'reload schema';
